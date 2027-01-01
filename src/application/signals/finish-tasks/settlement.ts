/** What happens when tasks end, continue, or are withdrawn. */
import {
  type ActorRef,
  awaitedRecordOf,
  awaitedRecords,
  type Comment,
  type InboxEntry,
  isAwaitedRecordSettled,
  isTaskFinal,
  type NewTask,
  type ResultFieldValues,
  type Signal,
  sendingAfter,
  type Task,
  type TaskOrigin,
  type TaskResult,
  waitingFor,
  withTasks,
} from "../../../model/index.ts";
import { existingRecords, readRecords } from "../records.ts";
import type { Senders } from "../senders.ts";
import {
  closeTask,
  INSTANCE_GONE,
  isLostMessage,
  makeId,
  newSignal,
  nowIso,
} from "../signal-rules.ts";
import type { FinishHost } from "./ports/host.ts";
import type { FinishRouting } from "./ports/routing.ts";
import type { FinishStore } from "./ports/store.ts";

const GOES_ON =
  "The work goes on. This comes again when all of it is finished.";

interface Worked {
  readonly handledBy?: string;
  readonly saved?: readonly string[];
}

export class Settlement {
  readonly #store: FinishStore;
  readonly #host: FinishHost;
  readonly #routing: FinishRouting;
  readonly #senders: Pick<Senders, "withReply" | "caller" | "mayRun">;
  /** Set while results are saved, because saving them must not look like a change by the user. */
  #saving = false;

  constructor(
    store: FinishStore,
    host: FinishHost,
    routing: FinishRouting,
    senders: Pick<Senders, "withReply" | "caller" | "mayRun">,
  ) {
    this.#store = store;
    this.#host = host;
    this.#routing = routing;
    this.#senders = senders;
  }

  /**
   * Applies changes the user made to the origins of unfinished work: withdrawn work closes, and
   * waiting work continues once its record is settled.
   */
  async refreshStored(): Promise<void> {
    if (this.#saving) return;
    await this.#store.runExclusive(async () => {
      const before = await this.#store.listSignals();
      const after = await this.refresh(before);
      if (after.every((s, i) => s === before[i])) return;
      await this.#store.saveSignals(after);
      this.#host.notify("signal-updated");
    });
  }

  /** True once everything that the task waits for is settled or deleted. */
  async canContinue(task: Task): Promise<boolean> {
    const playbook = await this.#host.currentPlaybook();
    if (!playbook) return false;
    const records = await existingRecords(this.#store, awaitedRecords(task));
    return records.every((record) => {
      const support = awaitedRecordOf(playbook, record.collection);
      return Boolean(support && isAwaitedRecordSettled(support, record));
    });
  }

  async handler(origin: TaskOrigin | undefined) {
    const playbook = await this.#host.currentPlaybook();
    return playbook?.taskOrigins?.find((h) => h.kind === origin?.kind);
  }

  /** Why nobody needs a result for this origin any more, or null if somebody does. */
  async withdrawnReason(
    origin: TaskOrigin | undefined,
  ): Promise<string | null> {
    if (!origin) return null;
    if (origin.kind === "comment") {
      const comment = await this.#store.getComment(origin.id);
      if (!comment) return "The comment was deleted.";
      return comment.status === "resolved" ? "The comment was resolved." : null;
    }
    const handler = await this.handler(origin);
    if (
      !handler ||
      handler.wantsResult(origin.id, await readRecords(this.#store))
    ) {
      return null;
    }
    return (
      handler.withdrawnReason ?? "This is already done, on hold, or removed."
    );
  }

  async refresh(signals: readonly Signal[]): Promise<Signal[]> {
    const out: Signal[] = [];
    for (const signal of signals) {
      const tasks = signal.tasks;
      if (tasks.every(isTaskFinal)) {
        out.push(signal);
        continue;
      }
      const { initiativeId } = signal;
      const next = await this.#host.inInitiative(initiativeId, async () => {
        if (!(await this.#host.currentPlaybook())) return tasks;
        const refreshed: Task[] = [];
        for (const task of tasks) {
          refreshed.push(
            isLostMessage(task)
              ? closeTask(task, INSTANCE_GONE)
              : await this.#refreshTask(task, signal, signals),
          );
        }
        return refreshed;
      });
      const changed = next.some((t, i) => t !== tasks[i]);
      out.push(changed ? withTasks(signal, next) : signal);
    }
    await this.afterChanges(out);
    return out;
  }

  /** What has to happen once tasks have ended. */
  async afterChanges(signals: Signal[]): Promise<void> {
    await this.#skipUnreachable(signals);
    await this.#endSeries(signals);
  }

  /**
   * Sends the last task of each series that several agents shared and that is over now. If one
   * goes on, for example because findings were sent back, its last task came too early.
   */
  async #endSeries(signals: Signal[]): Promise<void> {
    const seriesById = new Map<
      string,
      { signal: Signal; tasks: Task[]; kind: string }
    >();
    for (const signal of signals) {
      for (const task of signal.tasks) {
        const id = task.series;
        if (!id || !task.origin) continue;
        const known = seriesById.get(id);
        seriesById.set(id, {
          signal,
          kind: task.origin.kind,
          tasks: [...(known?.tasks ?? []), task],
        });
      }
    }
    for (const [id, { signal, tasks, kind }] of seriesById) {
      if (!tasks.every(isTaskFinal)) {
        this.#withdrawLast(signals, id);
        continue;
      }
      // An external agent that did all of it knows itself that this is the end.
      const agents = new Set(
        tasks.filter((t) => t.claimId || t.agent).map((t) => t.agent),
      );
      if (agents.size < 2 && !tasks.some((t) => t.instance)) continue;
      const earlier = signals.filter((s) =>
        s.tasks.some((t) => t.origin?.id === id),
      );
      // One that nobody started yet will see everything.
      if (earlier.some((s) => s.tasks.some((t) => t.status === "ready"))) {
        continue;
      }
      const sentAt = earlier.at(-1)?.createdAt ?? "";
      if (!tasks.some((t) => t.claimId && (t.finishedAt ?? "") > sentAt)) {
        continue;
      }
      const next = await this.#host
        .inInitiative(signal.initiativeId, async () => {
          const handler = await this.handler({ kind, id });
          return handler?.afterSeries?.(id, await readRecords(this.#store));
        })
        .catch(() => null); // The initiative is gone.
      if (!next) continue;
      const last = { ...next, origin: { kind: next.origin?.kind ?? kind, id } };
      const latest = tasks.reduce((a, b) =>
        (b.finishedAt ?? "") > (a.finishedAt ?? "") ? b : a,
      );
      signals.push(
        newSignal({ tasks: [last] }, signal.initiativeId, sendingAfter(latest)),
      );
      this.#host.notify("signal-emitted");
    }
  }

  /** Sends the tasks that a failed one leads to by itself. */
  async followFailure(
    signals: Signal[],
    { initiativeId, signalTarget }: Signal,
    failed: Task,
  ): Promise<void> {
    const { origin, series } = failed;
    if (!origin) return;
    const related = signals
      .filter((s) => s.initiativeId === initiativeId)
      .flatMap((s) => s.tasks)
      .filter((t) => t.origin?.kind === origin.kind);
    let next: readonly NewTask[] = [];
    await this.#host.inInitiative(initiativeId, async () => {
      const handler = await this.handler(origin);
      if (!handler?.afterFailure) return;
      const records = await readRecords(this.#store);
      await this.save(async () => {
        next =
          (await handler.afterFailure?.(origin.id, {
            records,
            upsertRecord: this.#host.upsertRecord,
            agentOf: (id) =>
              related.findLast((t) => t.origin?.id === id && t.agent)?.agent,
            isBusy: (id) =>
              related.some((t) => t.origin?.id === id && !isTaskFinal(t)),
          })) ?? [];
      });
    });
    if (next.length === 0) return;
    const tasks = next.map((t) => (series ? { ...t, series } : t));
    signals.push(
      newSignal({ signalTarget, tasks }, initiativeId, sendingAfter(failed)),
    );
    this.#host.notify("signal-emitted");
  }

  #withdrawLast(signals: Signal[], series: string): void {
    const isEarly = (t: Task) => t.origin?.id === series && !isTaskFinal(t);
    for (const [i, signal] of signals.entries()) {
      if (!signal.tasks.some(isEarly)) continue;
      signals[i] = withTasks(
        signal,
        signal.tasks.map((t) => (isEarly(t) ? closeTask(t, GOES_ON) : t)),
      );
      this.#host.notify("signal-updated");
    }
  }

  /** Closes tasks that wait for an origin that nobody is going to do. */
  async #skipUnreachable(signals: Signal[]): Promise<void> {
    const routing = await this.#routing.of(signals);
    const found: { signal: Signal; task: Task; reason: string }[] = [];
    for (const signal of signals) {
      for (const task of signal.tasks) {
        const title = await routing.unreachable(signal, task);
        if (title) found.push({ signal, task, reason: title });
      }
    }
    for (const { signal, reason } of found) {
      const same = found.filter(
        (f) => f.signal === signal && f.reason === reason,
      );
      const now = signals.find((s) => s.id === signal.id);
      const open = same
        .map((f) => now?.tasks?.find((t) => t.id === f.task.id))
        .filter((t) => t !== undefined && !isTaskFinal(t)) as Task[];
      if (!now || open.length === 0) continue;
      await this.settle(signals, now, open, {
        kind: "skipped",
        summary: `This needs "${reason}" first, which was not done.`,
        at: nowIso(),
      });
    }
  }

  async #refreshTask(
    task: Task,
    signal: Signal,
    signals: readonly Signal[],
  ): Promise<Task> {
    if (isTaskFinal(task)) return task;
    const withdrawn = await this.withdrawnReason(task.origin);
    if (withdrawn) return closeTask(task, withdrawn);
    if (task.status !== "waiting" || !(await this.canContinue(task))) {
      return task;
    }
    await this.save(() =>
      this.saveToOrigin(task.origin, { kind: "ready", at: nowIso() }),
    );
    const {
      waitingSince,
      waitsFor: _waitsFor,
      alsoWaitsFor: _alsoWaitsFor,
      waitingPages: _waitingPages,
      claimId: _claimId,
      ...rest
    } = task;
    const settled = await existingRecords(this.#store, awaitedRecords(task));
    const answered = settled.map(({ collection, id }) => ({ collection, id }));
    const waited = Date.now() - Date.parse(waitingSince ?? nowIso());
    const next: Task = {
      ...rest,
      status: "ready",
      waitedMs: (task.waitedMs ?? 0) + Math.max(0, waited),
      ...waitingFor(answered),
      ...(answered.length > 0 ? { answerPending: true } : {}),
    };
    if (settled.length === 0) return next;
    const playbook = await this.#host.currentPlaybook();
    const by = settled.flatMap(
      (record) =>
        (playbook &&
          awaitedRecordOf(playbook, record.collection)?.settledBy?.(record)) ??
        [],
    );
    const routing = await this.#routing.of(signals);
    return this.#senders.withReply(next, by, signal.initiativeId, (t) =>
      routing.refusesAnswer(signal, t),
    );
  }

  /** Tells the origin of a task that somebody chose another agent. Without one, it is Auto. */
  async saveChoice(
    origin: TaskOrigin | undefined,
    agent: string | undefined,
  ): Promise<void> {
    const handler = await this.handler(origin);
    if (!origin || !handler?.saveChosenAgent) return;
    const records = await readRecords(this.#store);
    await this.save(async () => {
      await handler.saveChosenAgent?.(origin.id, agent, {
        records,
        upsertRecord: this.#host.upsertRecord,
      });
    });
  }

  /** Saves a result in the origins of the tasks, then in the tasks, and reports it. */
  async settle(
    signals: Signal[],
    signal: Signal,
    finished: readonly Task[],
    result: TaskResult,
    {
      wholeSignal,
      fieldsByTask,
    }: {
      readonly wholeSignal?: boolean;
      readonly fieldsByTask?: ReadonlyMap<string, ResultFieldValues>;
    } = {},
  ): Promise<void> {
    await this.#host.inInitiative(signal.initiativeId, async () => {
      await this.#host.assertWritable();
      const results = new Map<string, TaskResult>();
      await this.save(async () => {
        for (const task of finished) {
          const resultFields = fieldsByTask?.get(task.id);
          // Finishing the whole signal can close a task without finishing its origin.
          const closes =
            wholeSignal &&
            (await this.handler(task.origin))?.finishesWithSignal === false;
          const own: TaskResult = {
            ...result,
            taskId: task.id,
            ...(resultFields ? { resultFields } : {}),
            ...(closes ? { kind: "closed" } : {}),
          };
          results.set(task.id, own);
          await this.saveToOrigin(task.origin, own, {
            handledBy: task.agent ?? "",
            saved: task.changed ?? [],
          });
        }
      });
      const tasks = signal.tasks.map((task) => {
        const own = results.get(task.id);
        return own ? applyResult(task, own, this.#senders.caller()) : task;
      });
      signals[signals.indexOf(signal)] = withTasks(signal, tasks);

      await this.#report(signal, finished, result, results);
      for (const task of finished) {
        if (results.get(task.id)?.kind === "done") {
          await this.#sendFollowing(signals, signal, task);
        }
      }
    });
  }

  /** Sends the work that a finished task leads to by itself. */
  async #sendFollowing(
    signals: Signal[],
    { initiativeId, signalTarget }: Signal,
    done: Task,
  ): Promise<void> {
    const { origin } = done;
    const handler = await this.handler(origin);
    if (!origin || !handler?.afterTask) return;
    const sending = sendingAfter(done);
    if ((await this.#senders.mayRun(sending, initiativeId)) === false) return;
    const open = signals
      .filter((s) => s.initiativeId === initiativeId)
      .flatMap((s) => s.tasks)
      .filter((t) => !isTaskFinal(t));
    const tasks = handler.afterTask(origin.id, {
      pages: await this.#store.listPages(),
      records: await readRecords(this.#store),
      iterations: await this.#store.listIterations(),
      isBusy: ({ kind, id }) =>
        open.some((t) => t.origin?.kind === kind && t.origin.id === id),
    });
    if (tasks.length === 0) return;
    const sent = newSignal(
      {
        signalTarget,
        tasks: await Promise.all(
          tasks.map(async ({ askedBy: _, chosenAgent: name, ...task }) =>
            name
              ? {
                  ...task,
                  chosenAgent: await this.#routing.findAgent(name, sending),
                }
              : task,
          ),
        ),
      },
      initiativeId,
      sending,
    );
    signals.push(
      withTasks(
        sent,
        await Promise.all(
          sent.tasks.map((task, i) => {
            const askedBy = tasks[i]?.askedBy ?? [];
            return askedBy.length > 0
              ? this.#senders.withReply(
                  task,
                  askedBy,
                  initiativeId,
                  () => false,
                )
              : task;
          }),
        ),
      ),
    );
    this.#host.notify("signal-emitted");
  }

  /** Tells the user in the inbox what came of tasks. */
  async #report(
    signal: Signal,
    finished: readonly Task[],
    result: TaskResult,
    results: ReadonlyMap<string, TaskResult>,
  ): Promise<void> {
    const initiativeId = await this.#store.currentInitiativeId();
    const entryFor = (
      tasks: readonly Task[],
      content: Pick<InboxEntry, "summary" | "kind" | "awaits" | "link">,
    ): InboxEntry => {
      const [first] = tasks;
      return {
        id: makeId("inb"),
        ...content,
        phase: first?.phase ?? "default",
        ...(first?.target?.id ? { targetId: first.target.id } : {}),
        initiativeId,
        signalId: signal.id,
        taskIds: tasks.map((t) => t.id),
        read: false,
        createdAt: result.at,
      };
    };

    const entries: InboxEntry[] = [];
    const usual: Task[] = [];
    for (const task of finished) {
      const handler =
        results.get(task.id)?.kind === "done"
          ? await this.handler(task.origin)
          : undefined;
      const notice =
        task.origin &&
        handler?.inboxNotice?.(task.origin.id, await readRecords(this.#store));
      if (notice === undefined) usual.push(task);
      else if (notice) entries.push(entryFor([task], notice));
    }
    if (usual.length > 0) {
      entries.push(
        entryFor(usual, {
          summary: result.summary ?? "Your answer is needed to continue.",
          ...(result.kind === "failed" ||
          result.kind === "skipped" ||
          result.kind === "waiting"
            ? { kind: result.kind }
            : {}),
        }),
      );
    }
    if (entries.length === 0) return;
    const inbox = await this.#store.listInbox();
    await this.#store.saveInbox([...entries, ...inbox].slice(0, 50));
  }

  async save(fn: () => Promise<void>): Promise<void> {
    const outer = this.#saving;
    this.#saving = true;
    try {
      await fn();
    } finally {
      this.#saving = outer;
    }
  }

  async saveToOrigin(
    origin: TaskOrigin | undefined,
    result: TaskResult,
    /** Who worked on it and what operations saved for it, if this is their result. */
    { handledBy, saved = [] }: Worked = {},
  ): Promise<void> {
    if (!origin) return;
    if (origin.kind === "comment") {
      const comment = await this.#store.getComment(origin.id);
      if (comment) {
        await this.#store.saveComment({
          ...applyToComment(comment, result),
          ...(handledBy === undefined ? {} : { handledBy }),
        });
      }
      return;
    }
    const handler = await this.handler(origin);
    await handler?.saveResult(origin.id, result, {
      records: await readRecords(this.#store),
      upsertRecord: this.#host.upsertRecord,
      saved,
    });
  }
}

function applyResult(
  task: Task,
  result: TaskResult,
  by: ActorRef | undefined,
): Task {
  const finished = { finishedAt: result.at, ...(by ? { finishedBy: by } : {}) };
  const summary = result.summary ? { summary: result.summary } : {};
  switch (result.kind) {
    case "done":
    case "failed":
      return {
        ...task,
        ...summary,
        status: result.kind,
        ...finished,
      };
    case "skipped":
      return {
        ...task,
        ...summary,
        status: "closed",
        skipped: true,
        ...finished,
      };
    case "closed":
      return { ...task, ...summary, status: "closed", ...finished };
    case "waiting": {
      const { waitsFor: _before, alsoWaitsFor: _others, ...rest } = task;
      return {
        ...rest,
        status: "waiting",
        ...(task.instance ? { keepsPlace: true } : {}),
        waitingSince: result.at,
        ...waitingFor(awaitedRecords(result)),
        ...(result.waitingPages ? { waitingPages: result.waitingPages } : {}),
      };
    }
    case "ready":
      return { ...task, status: "ready" };
  }
}

function applyToComment(comment: Comment, result: TaskResult): Comment {
  const { unfinished: _unfinished, ...open } = comment;
  switch (result.kind) {
    case "done":
      return {
        ...open,
        status: "resolved",
        ...(result.summary ? { resolutionNote: result.summary } : {}),
        resolvedAt: result.at,
      };
    case "failed":
    case "skipped":
    case "waiting":
      return {
        ...open,
        unfinished: {
          kind: result.kind,
          ...(result.summary ? { reason: result.summary } : {}),
          ...waitingFor(awaitedRecords(result)),
          at: result.at,
        },
      };
    default:
      return open;
  }
}
