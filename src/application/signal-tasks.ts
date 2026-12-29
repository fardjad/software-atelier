import {
  asNewTask,
  awaitedRecordOf,
  awaitedRecords,
  type ChangeList,
  type CollectionRecord,
  type CollectionRecordsMap,
  type Comment,
  createTasks,
  DEFAULT_CLAIM_MS,
  extractSavedPageText,
  findQuote,
  type InboxEntry,
  isAwaitedRecordSettled,
  isTaskClaimable,
  isTaskFinal,
  MESSAGE_ACTION,
  type NewTask,
  type OriginOverview,
  type PlaybookBundle,
  type RecordRef,
  type ResultField,
  type ResultFieldValues,
  type RoleCatalog,
  type Signal,
  type SignalTarget,
  type Task,
  type TaskDelivery,
  type TaskOrigin,
  type TaskOriginHandler,
  type TaskResult,
  type TaskResultKind,
  waitingFor,
  withTasks,
} from "../model/index.ts";
import { earlierChanges } from "./earlier-changes.ts";
import { allDependencies, contextText } from "./origin-overview.ts";
import type { ChangeTracker, DetectedChanges } from "./ports/change-tracker.ts";
import type { InitiativeSnapshot, Repository } from "./ports/repository.ts";
import {
  artifactOf,
  type Claimant,
  type InstanceClaimant,
  TaskRouting,
} from "./task-routing.ts";
import { threadFor, threadOf, threadText } from "./threads.ts";

function nowIso(): string {
  return new Date().toISOString();
}

function makeId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
}

const CANCELLED = "You cancelled this.";

function sameRecord(a: RecordRef | undefined, b: RecordRef): boolean {
  return a?.collection === b.collection && a.id === b.id;
}

const isAwaitedBy = (task: Task, ref: RecordRef): boolean =>
  awaitedRecords(task).some((r) => sameRecord(r, ref));

/** What tasks need from the service that owns the workspace. */
export interface TaskHost {
  readonly repo: Repository;
  readonly changes?: ChangeTracker | undefined;
  readonly notify: (reason: string) => void;
  readonly inInitiative: <T>(id: string, fn: () => Promise<T>) => Promise<T>;
  /** What the Playbook of the current initiative adds to tasks, or null if it is not loaded. */
  readonly roles: () => Promise<RoleCatalog>;
  readonly currentPlaybook: () => Promise<Pick<
    PlaybookBundle,
    "awaitedRecords" | "taskOrigins"
  > | null>;
  /** Rejects a change to the current initiative if its Playbook is not loaded. */
  readonly assertWritable: () => Promise<void>;
  readonly upsertRecord: (
    collection: string,
    id: string,
    data: Readonly<Record<string, unknown>>,
  ) => Promise<void>;
}

export interface ClaimedWork {
  readonly signal: Signal;
  /** Only those that this agent has to work on. */
  readonly tasks: readonly TaskDelivery[];
  /** Other agents can hold tasks of the same signal, so use this and not the one of the signal. */
  readonly claimId: string;
  /** Claims for project files that expired before this one. Their agents may have left changes. */
  readonly expired?: readonly {
    readonly claimId: string;
    readonly initiativeId: string;
  }[];
}

export interface FinishInput {
  readonly taskIds: readonly string[];
  readonly claimId: string;
  readonly result: TaskResultKind;
  readonly summary?: string;
  /** What the next agent should know, beyond the summary. */
  readonly next?: string;
  /** Reported values by field name, or a reader for the fields declared by each task's origin. */
  readonly resultFields?:
    | ResultFieldValues
    | ((fields: readonly ResultField[]) => ResultFieldValues);
  /** For a task that failed because of earlier work: the origins that have to be done again. */
  readonly about?: readonly string[];
  readonly waitsFor?: RecordRef;
  readonly alsoWaitsFor?: readonly RecordRef[];
  /** Pages that stay unfinished until the answer is there. */
  readonly waitingPages?: readonly string[];
  /** How long the claim on the remaining tasks lasts from now on. */
  readonly claimForMs?: number;
}

/** The next agent gets this without asking, so it has to stay short. */
const MAX_NEXT = 1000;
const MAX_LISTED = 30;

export interface WaitingTask {
  readonly id: string;
  readonly agent: string;
  readonly title: string;
  /** The kind of its origin. */
  readonly origin: string;
  readonly status: "ready" | "waiting";
  /** Why it cannot start yet, even if an instance is free. */
  readonly reason?: string;
}

const MAX_TITLE = 100;
const GOES_ON =
  "The work goes on. This comes again when all of it is finished.";
const INSTANCE_GONE = "The instance that had this message is gone.";

/** Only the instance that got a message knows what it is about, so nobody else can have it. */
const isLostMessage = (task: Task) =>
  task.action === MESSAGE_ACTION &&
  !task.answerPending &&
  isTaskClaimable(task, Date.now());

/** Tasks that had the project files when their agent disappeared. */
const expiredEdits = (signals: readonly Signal[], now: number) =>
  signals.flatMap((s) =>
    s.tasks.flatMap((t) =>
      t.status === "running" &&
      t.editsProjectFiles &&
      t.claimId &&
      isTaskClaimable(t, now)
        ? [{ claimId: t.claimId, initiativeId: s.initiativeId }]
        : [],
    ),
  );

/** A short title for a task, and where it comes from. */
export function describeTask(task: NewTask): {
  readonly title: string;
  readonly origin: string;
} {
  const kind = task.origin?.kind ?? task.action;
  const label = task.target?.label;
  const text = task.message.trim().split("\n")[0] ?? "";
  // The target of a comment is what it is about, and not what somebody wants.
  const isComment = kind === "comment";
  const title = (isComment ? text : label) || text || kind;
  return {
    title: title.length > MAX_TITLE ? `${title.slice(0, MAX_TITLE)}…` : title,
    origin: `${kind.replaceAll("-", " ")}${isComment && label ? ` on ${label}` : ""}`,
  };
}

export interface HeldTask {
  readonly id: string;
  readonly held: boolean;
  /** Why the agent does not have it any more. */
  readonly reason?: string;
}

export interface FinishOutcome {
  readonly finished: readonly string[];
  /** Tasks whose origin the user deleted or took care of. Their result was not saved. */
  readonly withdrawn: readonly {
    readonly taskId: string;
    readonly reason: string;
  }[];
  /** Set if the record to wait for is already settled. The tasks keep running. */
  readonly answer?: CollectionRecord;
  /** All of them, if the tasks wait for several. */
  readonly answers?: readonly CollectionRecord[];
  /** Tasks this claim still holds. */
  readonly remaining: readonly string[];
}

const signalGone = (what: string): string =>
  `${what} is not there. Its initiative was deleted, or it is on another branch. Nothing was saved. Stop here.`;

/** Hands out the work in signals and saves what came of it. Every method takes the write lock. */
export class SignalTasks {
  readonly #host: TaskHost;
  /** Set while results are saved, because saving them must not look like a change by the user. */
  #saving = false;

  constructor(host: TaskHost) {
    this.#host = host;
  }

  get #repo(): Repository {
    return this.#host.repo;
  }

  async emit(input: {
    readonly signalTarget?: SignalTarget;
    readonly tasks: readonly NewTask[];
  }): Promise<Signal> {
    const signal = newSignal(input, await this.#repo.currentInitiativeId());
    await this.#repo.saveSignals([...(await this.#repo.listSignals()), signal]);
    this.#host.notify("signal-emitted");
    return signal;
  }

  /** Sends one task, unless its origin already has an unfinished task. */
  async emitOnce(task: NewTask): Promise<boolean> {
    const input = { tasks: [task] };
    const signal = newSignal(input, await this.#repo.currentInitiativeId());
    if (isRequested(await this.#repo.listSignals(), signal)) return false;
    await this.emit(input);
    return true;
  }

  /** True if a task in this initiative continues once an agent receives this record. */
  async isAwaited(ref: RecordRef): Promise<boolean> {
    const initiativeId = await this.#repo.currentInitiativeId();
    return (await this.#repo.listSignals()).some(
      (s) =>
        s.initiativeId === initiativeId &&
        s.tasks.some(
          (t) =>
            isAwaitedBy(t, ref) && (t.status === "waiting" || t.answerPending),
        ),
    );
  }

  /** The series that the last task of an origin belongs to, if that task was not done. */
  async openSeries({ kind, id }: TaskOrigin): Promise<string | undefined> {
    const initiativeId = await this.#repo.currentInitiativeId();
    for (const signal of (await this.#repo.listSignals()).toReversed()) {
      if (signal.initiativeId !== initiativeId) continue;
      const task = signal.tasks.find(
        (t) => t.origin?.kind === kind && t.origin.id === id,
      );
      if (!task) continue;
      return task.status === "done" ? undefined : task.series;
    }
    return undefined;
  }

  /** Ids of the origins of this kind, in this initiative, that still have an unfinished task. */
  async unfinishedOrigins(kind: string): Promise<readonly string[]> {
    const initiativeId = await this.#repo.currentInitiativeId();
    return (await this.#repo.listSignals()).flatMap((s) =>
      s.initiativeId === initiativeId
        ? s.tasks.flatMap((t) =>
            t.origin?.kind === kind && !isTaskFinal(t) ? [t.origin.id] : [],
          )
        : [],
    );
  }

  /**
   * Claims all work of the next signal that has any. Work of an initiative whose Playbook is not
   * loaded stays where it is, because its result could not be saved.
   */
  async claimNext(
    target: SignalTarget | undefined,
    claimForMs: number = DEFAULT_CLAIM_MS,
    onSkipped?: (initiativeId: string) => void,
    claimant?: Claimant,
    /** Only these tasks, for an instance that waits for an answer. */
    only?: readonly string[],
  ): Promise<{
    readonly work: ClaimedWork;
    readonly together: readonly ClaimedWork[];
  } | null> {
    if (await this.#repo.areClaimsPaused()) return null;
    const by = await this.#asSaved(claimant);
    // Listeners poll, so look before taking the write lock.
    const stored = await this.#repo.listSignals();
    if (!(await this.#hasWork(stored, target, by))) return null;

    const claimed = await this.#repo.runExclusive(async () => {
      // It can have begun while this waited for the lock.
      if (await this.#repo.areClaimsPaused()) return null;
      const before = await this.#repo.listSignals();
      const signals = await this.#refresh(before);
      const now = Date.now();
      const routing = await this.#routing(signals, now);
      const claim = {
        claimId: makeId("clm"),
        claimExpiresAt: new Date(now + claimForMs).toISOString(),
      };
      const take = async (
        idx: number,
        wanted: ReadonlySet<Task>,
      ): Promise<ClaimedWork> => {
        const signal = signals[idx] as Signal;
        const taken: TaskDelivery[] = [];
        const tasks: Task[] = [];
        const expired = expiredEdits(signals, now);
        for (const task of signal.tasks) {
          if (!wanted.has(task)) {
            tasks.push(task);
            continue;
          }
          const {
            answerPending: _answerPending,
            keepsPlace: _keepsPlace,
            agent: _agent,
            instance: _instance,
            editsProjectFiles: _editsProjectFiles,
            leavesProjectFiles: _leavesProjectFiles,
            ...rest
          } = task;
          const assignment = await routing.assign(signal, task);
          const external = by && "external" in by ? by : undefined;
          const edits = by && !external && assignment.editsProjectFiles;
          const leaves =
            external &&
            !(await routing.editsAsExternal(signal, assignment, external));
          tasks.push({
            ...rest,
            ...claim,
            ...(by ? { agent: by.agent } : {}),
            ...(by && "instance" in by ? { instance: by.instance } : {}),
            ...(edits ? { editsProjectFiles: true } : {}),
            ...(leaves ? { leavesProjectFiles: true } : {}),
            status: "running",
          });
          const answers = await this.#in(signal, () =>
            this.#recordsOf(awaitedRecords(task)),
          );
          const base = asNewTask(task);
          let message = base.message;
          const sel = task.target?.textSelection;
          if (
            task.target?.kind === "text-selection" &&
            sel?.pageSlug &&
            sel.savedAnchor === true
          ) {
            const pages = await this.#in(signal, () => this.#repo.listPages());
            const page = pages.find((p) => p.slug === sel.pageSlug);
            if (page && !findQuote(extractSavedPageText(page), sel)) {
              message = `${message}\n\nNote: The quoted text is no longer on the page (the quote is from an earlier version). Work out from the page as it is now whether this comment still applies, and ask the user if you cannot tell.`;
            }
          }
          const effectiveRole =
            assignment.needs?.role ??
            assignment.role ??
            assignment.agent ??
            undefined;
          taken.push({
            id: task.id,
            ...base,
            message,
            ...delivered(answers),
            ...(effectiveRole ? { effectiveRole } : {}),
          });
        }
        const next = withTasks(
          // Keep the time of the first claim, so that an abandoned one does not change the numbers.
          { ...signal, claimedAt: signal.claimedAt ?? nowIso() },
          tasks,
        );
        signals[idx] = next;
        return { signal: next, tasks: taken, claimId: claim.claimId, expired };
      };
      /** The tasks of a signal that this agent gets now. */
      const choose = async (
        signal: Signal,
        waitsForAnswer?: (task: Task) => boolean,
      ): Promise<ReadonlySet<Task>> => {
        const chosen: Task[] = [];
        for (const task of signal.tasks) {
          if (only && !only.includes(task.id)) continue;
          if (waitsForAnswer && !waitsForAnswer(task)) continue;
          if (!(await routing.mayTake(signal, task, by))) continue;
          chosen.push(task);
        }
        if (!by || "external" in by) return new Set(chosen);
        // A task with its own needs runs alone. Comments about one artifact or in one thread
        // stay together when they are sent together.
        const individual = new Set<Task>();
        const freshContextTasks = new Set<Task>();
        for (const task of chosen) {
          const assigned = await routing.assign(signal, task);
          if (assigned.needs) individual.add(task);
          if (assigned.freshContext) freshContextTasks.add(task);
        }
        const threadAt = (task: Task) => threadOf(task) ?? "";
        const allowed = chosen.filter(
          (t) => !by.notThreads?.includes(threadAt(t)),
        );
        const matchesAffinity = (t: Task): boolean => {
          const aff = by.affinity;
          if (!aff) return true;
          if (freshContextTasks.has(t)) return false;
          if (t.series !== aff.series) return false;
          const groupMatch =
            aff.contextGroup !== undefined &&
            t.contextGroup === aff.contextGroup;
          const depMatch =
            aff.afterOriginId !== undefined &&
            (t.dependsOn?.includes(aff.afterOriginId) ?? false);
          return groupMatch || depMatch;
        };
        const first = allowed.find(
          (t) =>
            (!by.threads || by.threads.includes(threadAt(t))) &&
            matchesAffinity(t),
        );
        if (!first) return new Set();
        if (individual.has(first)) return new Set([first]);
        const comments = allowed.filter((t) => !individual.has(t));
        // These wait for the same answer, so they continue together wherever they belong.
        if (only || waitsForAnswer) return new Set(comments);
        const artifact = artifactOf(first);
        return new Set(
          comments.filter(
            (t) =>
              t === first ||
              (artifact !== null && artifactOf(t) === artifact) ||
              (threadAt(t) !== "" && threadAt(t) === threadAt(first)),
          ),
        );
      };

      for (const [idx, signal] of signals.entries()) {
        if (target && signal.signalTarget !== target) continue;
        if (!signal.tasks.some((t) => isTaskClaimable(t, now))) continue;
        const chosen = await choose(signal);
        if (chosen.size === 0) continue;
        if (!(await this.#in(signal, this.#host.currentPlaybook))) {
          onSkipped?.(signal.initiativeId);
          continue;
        }
        const answers = [...chosen].flatMap((t) =>
          t.answerPending ? awaitedRecords(t) : [],
        );
        const work = await take(idx, chosen);
        const together: ClaimedWork[] = [];
        for (const [other, s] of signals.entries()) {
          if (other === idx || s.initiativeId !== signal.initiativeId) continue;
          const sameAnswer = (t: Task) =>
            Boolean(t.answerPending) &&
            answers.some((ref) => isAwaitedBy(t, ref));
          const same = await choose(s, sameAnswer);
          if (same.size > 0) together.push(await take(other, same));
        }
        await this.#repo.saveSignals(signals);
        return { work, together };
      }
      if (signals.some((s, i) => s !== before[i])) {
        await this.#repo.saveSignals(signals);
      }
      return null;
    });
    if (claimed) this.#host.notify("signal-updated");
    return claimed;
  }

  /** A message for an instance is a task that this instance has from the start. */
  async startMessage(
    message: string,
    claimForMs: number,
    by: Pick<InstanceClaimant, "agent" | "instance">,
  ): Promise<ClaimedWork> {
    return this.#repo.runExclusive(async () => {
      if (await this.#repo.areClaimsPaused()) {
        throw new Error(
          "Atelier is about to restart and takes no new work. Send the message again after that.",
        );
      }
      const id = makeId("sig");
      const claimId = makeId("clm");
      const now = nowIso();
      const task: NewTask = {
        action: MESSAGE_ACTION,
        message,
        chosenAgent: by.agent,
      };
      const signal = withTasks(
        {
          id,
          signalTarget: "workspace",
          initiativeId: await this.#repo.currentInitiativeId(),
          createdAt: now,
          claimedAt: now,
          tasks: [],
        },
        createTasks(id, [task]).map((created) => ({
          ...created,
          status: "running",
          claimId,
          claimExpiresAt: new Date(Date.now() + claimForMs).toISOString(),
          agent: by.agent,
          instance: by.instance,
        })),
      );
      await this.#repo.saveSignals([
        ...(await this.#repo.listSignals()),
        signal,
      ]);
      this.#host.notify("signal-updated");
      return {
        signal,
        claimId,
        tasks: signal.tasks.map((t) => ({ id: t.id, ...task })),
      };
    });
  }

  /** Why nobody waits for an answer for these tasks any longer, or null if they still wait. */
  async whyGone(taskIds: readonly string[]): Promise<string | null> {
    const tasks = (await this.#repo.listSignals())
      .flatMap((s) => s.tasks)
      .filter((t) => taskIds.includes(t.id));
    if (tasks.some((t) => t.status === "waiting" || t.status === "ready")) {
      return null;
    }
    return (
      tasks.find((t) => t.status === "closed")?.summary ??
      "Another agent has this task now."
    );
  }

  /**
   * Extends a claim on everything it still holds. This also works after it ran out, as long as no
   * other agent has the work. An agent can stand still for that long, for example while the
   * computer sleeps.
   */
  async renew(
    signalId: string,
    claimId: string,
    claimForMs: number = DEFAULT_CLAIM_MS,
  ): Promise<Signal> {
    return this.#repo.runExclusive(async () => {
      const signals = [...(await this.#repo.listSignals())];
      const signal = this.#find(signals, signalId);
      if (!this.#holds(signal, claimId)) throw lostClaim(signal, claimId);
      this.#extend(signals, claimId, claimForMs);
      await this.#repo.saveSignals(signals);
      this.#host.notify("signal-updated");
      return this.#find(signals, signalId);
    });
  }

  /** Whether an agent still has these tasks, and why not. */
  async held(
    claimId: string,
    taskIds: readonly string[],
  ): Promise<readonly HeldTask[]> {
    const tasks = (await this.#repo.listSignals()).flatMap((s) => s.tasks);
    return taskIds.map((id) => {
      const task = tasks.find((t) => t.id === id);
      const held = task?.status === "running" && task.claimId === claimId;
      return {
        id,
        held,
        ...(held
          ? {}
          : {
              reason:
                task?.status === "closed" && task.summary
                  ? task.summary
                  : "Another agent has this task now.",
            }),
      };
    });
  }

  /** Returns claimed work to the queue and invalidates the claim. */
  async release(signalId: string, claimId?: string): Promise<Signal> {
    const left = claimId ? await this.#leftFiles(claimId) : [];
    return this.#repo.runExclusive(async () => {
      const signals = [...(await this.#repo.listSignals())];
      const signal = await this.#findFor(signals, signalId, claimId);
      if (signal.status === "done") {
        throw new Error(`Signal "${signalId}" is already done`);
      }
      if (claimId !== undefined && !this.#holds(signal, claimId)) {
        throw lostClaim(signal, claimId);
      }
      const released = withTasks(
        signal,
        signal.tasks.map((task): Task => {
          if (task.status !== "running") return task;
          if (
            claimId === undefined ? task.instance : task.claimId !== claimId
          ) {
            return task;
          }
          const ready = withoutClaim(task, left);
          return isLostMessage(ready) ? closeTask(ready, INSTANCE_GONE) : ready;
        }),
      );
      signals[signals.indexOf(signal)] = released;
      await this.#repo.saveSignals(signals);
      this.#host.notify("signal-updated");
      return released;
    });
  }

  /**
   * Withdraws work that no agent has started, or one task of it. The user can send it again
   * later.
   */
  async cancel(signalId: string, taskId?: string): Promise<Signal> {
    return this.#repo.runExclusive(async () => {
      const signals = await this.#refresh(await this.#repo.listSignals());
      const signal = await this.#findHere(signals, signalId);
      const ready = signal.tasks.filter(
        (t) => t.status === "ready" && (!taskId || t.id === taskId),
      );
      if (ready.length === 0 || (!taskId && signal.status !== "ready")) {
        throw new Error(
          "An agent already started on this, or it is finished. Nothing was cancelled.",
        );
      }
      await this.#settle(signals, signal, ready, {
        kind: "skipped",
        summary: CANCELLED,
        at: nowIso(),
      });
      await this.#afterChanges(signals);
      await this.#repo.saveSignals(signals);
      this.#host.notify("signal-updated");
      return this.#find(signals, signalId);
    });
  }

  /** Saves a result for one or more tasks. Each origin accepts its own result fields. */
  async finish(input: FinishInput): Promise<FinishOutcome> {
    const { claimId, result, about } = input;
    if (result !== "waiting" && !input.summary?.trim()) {
      throw new Error(
        result === "done"
          ? "Say what was done with --summary."
          : `Say why the work was ${result} with --summary.`,
      );
    }
    const next = input.next?.trim();
    if (next && next.length > MAX_NEXT) {
      throw new Error(
        `Tell the next agent at most ${MAX_NEXT} characters (this has ${next.length}). It can open the changes itself.`,
      );
    }
    const detected = await this.#detect(input);
    return this.#repo.runExclusive(async () => {
      const signals = await this.#refresh(await this.#repo.listSignals());
      const withdrawn: { taskId: string; reason: string }[] = [];
      const open: { signal: Signal; task: Task }[] = [];
      for (const taskId of new Set(input.taskIds)) {
        const signal = signals.find((s) =>
          s.tasks.some((t) => t.id === taskId),
        );
        const task = signal?.tasks?.find((t) => t.id === taskId);
        if (!signal || !task) {
          throw new Error(signalGone(`The signal with the task "${taskId}"`));
        }
        if (task.claimId !== claimId) {
          throw new Error(
            `Claim "${claimId}" does not hold task "${taskId}" (task is ${task.status}). Another agent may have it. Nothing was changed.`,
          );
        }
        if (task.status === "closed" && !task.skipped) {
          withdrawn.push({ taskId, reason: task.summary ?? "" });
        } else if (task.status === "waiting" && input.result === "skipped") {
          // The user stopped the instance that waits for an answer.
          open.push({ signal, task });
        } else if (task.status !== "running") {
          throw new Error(
            `Task "${taskId}" already has a result (${task.status}). Nothing was changed.`,
          );
        } else if (isTaskClaimable(task, Date.now())) {
          throw claimRanOut(claimId);
        } else {
          open.push({ signal, task });
        }
      }

      const fieldsByTask = await this.#findings(open, input);
      const awaited = awaitedRecords(input);
      const settled: CollectionRecord[] = [];
      for (const ref of awaited) {
        const record = await this.#awaitRecord(signals, open, ref);
        if (record) settled.push(record);
      }
      const isAnswered =
        awaited.length > 0 && settled.length === awaited.length;
      const at = nowIso();
      const outcome: TaskResult = {
        kind: result,
        at,
        ...(input.summary ? { summary: input.summary.trim() } : {}),
        ...(next ? { next } : {}),
        ...(about?.length ? { about: [...new Set(about)] } : {}),
        ...(detected ? { changes: shorten(detected.changes) } : {}),
        ...waitingFor(awaited),
        ...(input.waitingPages?.length
          ? { waitingPages: input.waitingPages }
          : {}),
      };
      if (result === "waiting" && awaited.length === 0) {
        throw new Error("Say which record the task waits for.");
      }
      if (!isAnswered) {
        for (const signal of new Set(open.map((o) => o.signal))) {
          const tasks = open.filter((o) => o.signal === signal);
          await this.#settle(
            signals,
            signal,
            tasks.map((o) => o.task),
            outcome,
            { fieldsByTask },
          );
        }
        if (result === "failed" || result === "skipped") {
          this.#leave(
            signals,
            open.map((o) => o.task.id),
            detected?.changes.files ?? [],
          );
        }
        // This comes before the tasks that wait for these are closed.
        if (result === "failed") {
          for (const { signal, task } of open) {
            await this.#followFailure(signals, signal, task);
          }
        }
      }
      // The agent knows now that this work was withdrawn, so it no longer works on it.
      this.#freePlaces(signals, (t) =>
        withdrawn.some((w) => w.taskId === t.id),
      );
      // The agent is still there, so it keeps the tasks that depend on this one.
      this.#extend(signals, claimId, input.claimForMs ?? DEFAULT_CLAIM_MS);
      await this.#afterChanges(signals);
      await this.#repo.saveSignals(signals);
      // Only once the results are saved, so that a failed change can be reported again.
      await this.#repo.afterChange(() =>
        detected?.keep(open.map((o) => o.task.id)),
      );
      this.#host.notify("signal-updated");
      return {
        finished: isAnswered ? [] : open.map((o) => o.task.id),
        withdrawn,
        ...(isAnswered ? delivered(settled) : {}),
        remaining: signals.flatMap((s) =>
          s.tasks
            .filter((t) => t.status === "running" && t.claimId === claimId)
            .map((t) => t.id),
        ),
      };
    });
  }

  /**
   * Finishes everything in a signal that is ready or running. Work that waits for the user, that
   * failed, or whose answer no agent has received yet keeps its status.
   */
  async finishSignal(
    signalId: string,
    summary: string,
    claimId?: string,
  ): Promise<Signal> {
    return this.#repo.runExclusive(async () => {
      const signals = await this.#refresh(await this.#repo.listSignals());
      const signal = await this.#findFor(signals, signalId, claimId);
      const tasks = signal.tasks;
      const routing = await this.#routing(signals);
      const rest: Task[] = [];
      for (const t of tasks) {
        const assignment = await routing.assign(signal, t);
        const included =
          claimId !== undefined
            ? t.status === "running" && t.claimId === claimId
            : // Without a claim, this can only mean the work of an agent of the user.
              t.status === "running"
              ? !t.instance
              : t.status === "ready" &&
                !t.answerPending &&
                !assignment.active &&
                !assignment.external &&
                !assignment.away;
        if (included) rest.push(t);
      }
      if (
        claimId !== undefined &&
        rest.some((t) => isTaskClaimable(t, Date.now()))
      ) {
        throw claimRanOut(claimId);
      }
      const claims = new Set(rest.flatMap((t) => t.claimId ?? []));
      if (claimId === undefined && claims.size > 1) {
        throw new Error(
          "Several agents work on this signal. Say with --claim which work is yours.",
        );
      }
      if (rest.length > 0) {
        await this.#settle(
          signals,
          signal,
          rest,
          { kind: "done", summary, at: nowIso() },
          { wholeSignal: true },
        );
      } else if (
        claimId !== undefined &&
        (signal.status === "ready" ||
          signal.status === "claimed" ||
          !tasks.some((t) => t.claimId === claimId))
      ) {
        throw lostClaim(signal, claimId);
      }
      await this.#afterChanges(signals);
      await this.#repo.saveSignals(signals);
      this.#host.notify("signal-updated");
      return this.#find(signals, signalId);
    });
  }

  /**
   * Gives a task that nobody works on to another agent. An empty `agent` means Auto. If a claim on
   * it ran out, the earlier agent cannot renew it any more, but it can keep its other tasks.
   */
  async chooseTaskAgent(
    signalId: string,
    taskId: string,
    agent: string,
  ): Promise<Signal> {
    const lost = (await this.#repo.listSignals())
      .flatMap((s) => s.tasks)
      .find((t) => t.id === taskId && t.status === "running")?.claimId;
    const left = lost ? await this.#leftFiles(lost) : [];
    return this.#repo.runExclusive(async () => {
      const signals = [...(await this.#repo.listSignals())];
      const signal = await this.#findHere(signals, signalId);
      const task = signal.tasks.find((t) => t.id === taskId);
      if (!task || !isTaskClaimable(task, Date.now())) {
        throw new Error(
          "An agent already started this, or it is finished, so you cannot choose another one.",
        );
      }
      if ((await this.#routing(signals)).askerOf(signal, task)) {
        throw new Error(
          "The agent that asked gets the answer, because it knows what it is for.",
        );
      }
      const changed = withTasks(
        signal,
        signal.tasks.map((t) =>
          t === task
            ? chooseAgent(
                t.status === "running"
                  ? withoutClaim(t, t.claimId === lost ? left : [])
                  : t,
                agent,
              )
            : t,
        ),
      );
      signals[signals.indexOf(signal)] = changed;
      await this.#repo.saveSignals(signals);
      await this.#in(signal, async () => {
        if (task.origin?.kind !== "comment") return;
        const comment = await this.#repo.getComment(task.origin.id);
        if (!comment) return;
        const { agent: _before, ...rest } = comment;
        await this.#repo.saveComment(agent ? { ...rest, agent } : rest);
      });
      this.#host.notify("signal-updated");
      return changed;
    });
  }

  /**
   * Offers failed or skipped work to an agent again. The old result stays in the history. An empty
   * `agent` means Auto, and without one the earlier choice stays.
   */
  async sendAgain(
    signalId: string,
    taskIds?: readonly string[],
    agent?: string,
  ): Promise<Signal> {
    return this.#repo.runExclusive(async () => {
      const signals = [...(await this.#repo.listSignals())];
      const signal = await this.#findHere(signals, signalId);
      const again = signal.tasks.filter(
        (t) =>
          (t.status === "failed" || t.skipped) &&
          !t.sentAgainAs &&
          (!taskIds || taskIds.includes(t.id)),
      );
      if (again.length === 0) {
        throw new Error("There is no failed or skipped work to send again.");
      }
      return this.#in(signal, async () => {
        await this.#host.assertWritable();
        const sent: Task[] = [];
        let missing: string | undefined;
        for (const task of again) {
          if (await this.#withdrawnReason(task.origin)) continue;
          if (task.origin) {
            const busy = await this.unfinishedOrigins(task.origin.kind);
            if (busy.includes(task.origin.id)) continue;
            const needs = (await this.#handler(task.origin))?.needs?.(
              task.origin.id,
              await this.#records(),
            );
            const first = needs?.dependencies.find(
              (d) =>
                !d.done &&
                !busy.includes(d.id) &&
                !again.some((t) => t.origin?.id === d.id),
            );
            if (first) {
              missing ??= first.title;
              continue;
            }
          }
          sent.push(task);
        }
        if (sent.length === 0) {
          if (missing) {
            throw new Error(
              `This needs "${missing}" first, which is not done.`,
            );
          }
          throw new Error(
            "This work is no longer wanted, or an agent already has it again.",
          );
        }
        const next = await this.emit({
          signalTarget: signal.signalTarget,
          tasks: sent.map((t) => chooseAgent(asNewTask(t), agent)),
        });
        await this.#save(async () => {
          for (const task of sent) {
            await this.#saveToOrigin(task.origin, {
              kind: "ready",
              at: nowIso(),
            });
            if (task.origin?.kind !== "comment") continue;
            const comment = await this.#repo.getComment(task.origin.id);
            if (comment) {
              await this.#repo.saveComment({ ...comment, signalId: next.id });
            }
          }
        });
        const latest = [...(await this.#repo.listSignals())];
        const idx = latest.findIndex((s) => s.id === signalId);
        latest[idx] = withTasks(
          signal,
          signal.tasks.map((t) =>
            sent.includes(t) ? { ...t, sentAgainAs: next.id } : t,
          ),
        );
        await this.#repo.saveSignals(latest);
        return next;
      });
    });
  }

  /** Sends one comment again, also if its earlier task is only known on another computer. */
  async sendCommentAgain(commentId: string, agent?: string): Promise<Signal> {
    return this.#repo.runExclusive(async () => {
      const comment = await this.#repo.getComment(commentId);
      if (!comment) throw new Error(`Comment "${commentId}" not found`);
      const busy = await this.unfinishedOrigins("comment");
      if (!comment.unfinished || busy.includes(commentId)) {
        throw new Error("An agent can still finish this comment.");
      }
      const initiativeId = await this.#repo.currentInitiativeId();
      for (const signal of await this.#repo.listSignals()) {
        if (signal.initiativeId !== initiativeId) continue;
        const task = signal.tasks.find(
          (t) =>
            t.origin?.kind === "comment" &&
            t.origin.id === commentId &&
            (t.status === "failed" || t.skipped) &&
            !t.sentAgainAs,
        );
        if (task) return this.sendAgain(signal.id, [task.id], agent);
      }
      const { unfinished: _unfinished, ...open } = comment;
      const signal = await this.emit({
        signalTarget: comment.context?.selfDev ? "self-dev" : "workspace",
        tasks: [
          chooseAgent(
            {
              action: "comment",
              phase: comment.phase,
              target: comment.target,
              message: comment.body,
              ...(comment.agent ? { chosenAgent: comment.agent } : {}),
              ...threadFor(await this.#repo.listComments(), comment),
              origin: { kind: "comment", id: commentId },
            },
            agent,
          ),
        ],
      });
      await this.#repo.saveComment({
        ...open,
        status: "sent",
        signalId: signal.id,
      });
      return signal;
    });
  }

  /**
   * Applies changes the user made to the origins of unfinished work: withdrawn work closes, and
   * waiting work continues once its record is settled.
   */
  async refreshStored(): Promise<void> {
    if (this.#saving) return;
    await this.#repo.runExclusive(async () => {
      const before = await this.#repo.listSignals();
      const after = await this.#refresh(before);
      if (after.every((s, i) => s === before[i])) return;
      await this.#repo.saveSignals(after);
      this.#host.notify("signal-updated");
    });
  }

  async #in<T>(signal: Signal, fn: () => Promise<T>): Promise<T> {
    return this.#host.inInitiative(signal.initiativeId, fn);
  }

  /** A claim proves who has the work. Without one, the signal has to be from this initiative. */
  async #findFor(
    signals: readonly Signal[],
    id: string,
    claimId: string | undefined,
  ): Promise<Signal> {
    return claimId === undefined
      ? this.#findHere(signals, id)
      : this.#find(signals, id);
  }

  async #findHere(signals: readonly Signal[], id: string): Promise<Signal> {
    const signal = this.#find(signals, id);
    if (signal.initiativeId !== (await this.#repo.currentInitiativeId())) {
      throw new Error(
        `Signal "${id}" belongs to the initiative "${signal.initiativeId}", not to this one. Nothing was changed.`,
      );
    }
    return signal;
  }

  #find(signals: readonly Signal[], id: string): Signal {
    const signal = signals.find((s) => s.id === id);
    if (!signal) throw new Error(signalGone(`Signal "${id}"`));
    return signal;
  }

  #holds(signal: Signal, claimId: string): boolean {
    return signal.tasks.some(
      (t) => t.status === "running" && t.claimId === claimId,
    );
  }

  /** Renews everything a claim holds, and never shortens it. */
  #extend(signals: Signal[], claimId: string, claimForMs: number): void {
    const until = new Date(Date.now() + claimForMs).toISOString();
    for (const [i, signal] of signals.entries()) {
      if (!this.#holds(signal, claimId)) continue;
      signals[i] = withTasks(
        signal,
        signal.tasks.map((t) =>
          t.status === "running" &&
          t.claimId === claimId &&
          (t.claimExpiresAt ?? "") < until
            ? { ...t, claimExpiresAt: until }
            : t,
        ),
      );
    }
  }

  /** The user can change what an external agent does, also while its listener runs. */
  async #asSaved(by: Claimant | undefined): Promise<Claimant | undefined> {
    if (!by || !("external" in by)) return by;
    const saved = (await this.#repo.getExternalAgents()).find(
      (a) => a.id === by.agent && a.initiativeId === by.initiativeId,
    );
    if (!saved) return by;
    const { roles: _said, ...rest } = by;
    return {
      ...rest,
      ...(saved.roles ? { roles: saved.roles } : {}),
    };
  }

  async #hasWork(
    signals: readonly Signal[],
    target: SignalTarget | undefined,
    by: Claimant | undefined,
  ): Promise<boolean> {
    const now = Date.now();
    const routing = await this.#routing(signals, now);
    for (const signal of signals) {
      if (target && signal.signalTarget !== target) continue;
      for (const task of signal.tasks) {
        if (await routing.mayTake(signal, task, by)) return true;
        // Nobody can start this, so somebody has to close it.
        if (await routing.unreachable(signal, task)) return true;
        if (task.status !== "waiting") continue;
        const continues = await this.#in(signal, () =>
          this.#canContinue(task),
        ).catch(() => false); // Its initiative is on another branch.
        if (continues) return true;
      }
    }
    return false;
  }

  async #record(ref: RecordRef | undefined): Promise<CollectionRecord | null> {
    return ref ? this.#repo.getRecord(ref.collection, ref.id) : null;
  }

  /** Those that still exist. */
  async #recordsOf(refs: readonly RecordRef[]): Promise<CollectionRecord[]> {
    const found = await Promise.all(refs.map((ref) => this.#record(ref)));
    return found.filter((r) => r !== null);
  }

  /** True once everything that the task waits for is settled or deleted. */
  async #canContinue(task: Task): Promise<boolean> {
    const playbook = await this.#host.currentPlaybook();
    if (!playbook) return false;
    const records = await this.#recordsOf(awaitedRecords(task));
    return records.every((record) => {
      const support = awaitedRecordOf(playbook, record.collection);
      return Boolean(support && isAwaitedRecordSettled(support, record));
    });
  }

  async #records(): Promise<CollectionRecordsMap> {
    const map: Record<string, readonly CollectionRecord[]> = {};
    for (const name of await this.#repo.listCollectionNames()) {
      map[name] = await this.#repo.listRecords(name);
    }
    return map;
  }

  /** Validates what was reported and keeps the values accepted by each task's origin. */
  async #findings(
    open: readonly { readonly signal: Signal; readonly task: Task }[],
    { result, resultFields, about = [] }: FinishInput,
  ): Promise<ReadonlyMap<string, ResultFieldValues>> {
    const accepted = new Map<string, ResultFieldValues>();
    for (const { signal, task } of open) {
      const { origin } = task;
      await this.#in(signal, async () => {
        const handler = await this.#handler(origin);
        const fields = handler?.resultFields ?? [];
        const reported =
          typeof resultFields === "function"
            ? resultFields(fields)
            : resultFields;
        const unknown =
          reported &&
          Object.keys(reported).find(
            (name) => !fields.some((field) => field.name === name),
          );
        if (unknown) {
          throw new Error(
            `The task takes no "${unknown}". Nothing was changed.`,
          );
        }
        const records =
          handler && (fields.length || about.length)
            ? await this.#records()
            : {};
        if (origin) {
          let values: Record<string, unknown> | undefined;
          for (const field of fields) {
            const value = field.accept({
              originId: origin.id,
              records,
              result,
              reported: reported?.[field.name],
              taskCount: open.length,
            });
            if (value !== undefined) {
              values ??= {};
              values[field.name] = value;
            }
          }
          if (values) accepted.set(task.id, values);
        }
        if (about.length === 0) return;
        if (result !== "failed") {
          throw new Error(
            "Only a failed task can say what has to be done again. Nothing was changed.",
          );
        }
        const origins = handler?.overview?.(records) ?? [];
        for (const id of about) {
          const other = origins.find((s) => s.id === id);
          if (!other || !origin || id === origin.id) {
            throw new Error(
              `There is no other origin "${id}" that this could be about. Nothing was changed.`,
            );
          }
          if (allDependencies(other, origins).has(origin.id)) {
            throw new Error(
              `"${other.title}" comes after this one, so it cannot be done again before it. Nothing was changed.`,
            );
          }
        }
      });
    }
    return accepted;
  }

  /** What changed since the claim, for work that others can read about. */
  async #detect({ claimId, result, taskIds }: FinishInput) {
    if (result === "waiting") return null;
    const { changes } = this.#host;
    const signal = (await this.#repo.listSignals()).find((s) =>
      s.tasks.some((t) => t.id === taskIds[0] && t.claimId === claimId),
    );
    const task = signal?.tasks?.find((t) => t.id === taskIds[0]);
    if (!changes || !signal) return null;
    const { origin, editsProjectFiles } = task ?? {};
    return this.#in(signal, async () => {
      const handler = await this.#handler(origin);
      if (!(handler?.overview && result !== "skipped") && !editsProjectFiles) {
        return null;
      }
      const id = await this.#repo.currentInitiativeId();
      return changes.detect(claimId, id, handler?.collection);
    });
  }

  /** The project files that changed under a claim which did not end with a result. */
  async #leftFiles(
    claimId: string,
    initiativeId?: string,
  ): Promise<readonly string[]> {
    const signals = await this.#repo.listSignals();
    const own = signals.find((s) =>
      s.tasks.some((t) => t.claimId === claimId && t.editsProjectFiles),
    );
    const id = initiativeId ?? own?.initiativeId;
    if (!id) return [];
    const detected = await this.#host.changes?.detect(claimId, id);
    return detected?.changes.files.slice(0, MAX_LISTED) ?? [];
  }

  /** Remembers what an agent left behind in the project, for the next one that edits it. */
  #leave(
    signals: Signal[],
    taskIds: readonly string[],
    files: readonly string[],
  ): void {
    if (files.length === 0) return;
    for (const [i, signal] of signals.entries()) {
      if (!signal.tasks.some((t) => taskIds.includes(t.id))) continue;
      signals[i] = {
        ...signal,
        tasks: signal.tasks.map((t) =>
          taskIds.includes(t.id) && t.editsProjectFiles
            ? { ...t, leftFiles: files.slice(0, MAX_LISTED) }
            : t,
        ),
      };
    }
  }

  /** What earlier agents left behind. Each next task hears about it once, a second attempt always. */
  async #takeLeftFiles(work: ClaimedWork): Promise<string | undefined> {
    const files = new Set<string>();
    for (const { claimId, initiativeId } of work.expired ?? []) {
      for (const f of await this.#leftFiles(claimId, initiativeId))
        files.add(f);
    }
    await this.#repo.runExclusive(async () => {
      const own = work.tasks.map((t) => t.id);
      const origins = work.tasks.map((t) => t.origin);
      const signals = [...(await this.#repo.listSignals())];
      let found = false;
      for (const [i, signal] of signals.entries()) {
        const tasks = signal.tasks.map((task): Task => {
          const { leftFiles, ...rest } = task;
          if (!leftFiles) return task;
          const again =
            own.includes(task.id) ||
            (signal.initiativeId === work.signal.initiativeId &&
              origins.some(
                (s) =>
                  s && s.kind === task.origin?.kind && s.id === task.origin.id,
              ));
          if (task.leftFilesTold && !again) return task;
          for (const f of leftFiles) files.add(f);
          found = true;
          return own.includes(task.id)
            ? rest
            : { ...task, leftFilesTold: true };
        });
        signals[i] = { ...signal, tasks };
      }
      if (found) await this.#repo.saveSignals(signals);
    });
    if (files.size === 0) return undefined;
    return [
      "An earlier task ended before it was done. It left changes in these files of the project, and nothing was reverted. Look at them before you edit.",
      ...[...files].slice(0, MAX_LISTED).map((f) => `- ${f}`),
    ].join("\n");
  }

  /** The origins of a kind that agents can read about, or of all kinds, in this initiative. */
  async overview(kind?: string): Promise<readonly OriginOverview[]> {
    const initiativeId = await this.#repo.currentInitiativeId();
    const running = new Set(
      (await this.#repo.listSignals())
        .filter((s) => s.initiativeId === initiativeId)
        .flatMap((s) => s.tasks)
        .filter((t) => t.status === "running" && t.origin)
        .map((t) => `${t.origin?.kind} ${t.origin?.id}`),
    );
    const playbook = await this.#host.currentPlaybook();
    const records = await this.#records();
    return (playbook?.taskOrigins ?? [])
      .filter((h) => !kind || h.kind === kind)
      .flatMap((h) =>
        (h.overview?.(records) ?? []).map((s) => ({
          ...withShown(h, s),
          ...(running.has(`${h.kind} ${s.id}`) ? { status: "running" } : {}),
        })),
      );
  }

  /** Remembers where claimed work starts, and adds what the agent has to know about others. */
  async prepare(claimed: ClaimedWork): Promise<ClaimedWork> {
    const { expired: _expired, ...work } = claimed;
    return this.#in(work.signal, async () => {
      const playbook = await this.#host.currentPlaybook();
      const kinds = new Set(
        playbook?.taskOrigins?.flatMap((h) =>
          h.overview || h.resultFields ? [h.kind] : [],
        ),
      );
      const kindOf = (task: TaskDelivery) => task.origin?.kind ?? "comment";
      const signals = await this.#repo.listSignals();
      const routing = await this.#routing(signals);
      const earlierOf = ({ id }: TaskDelivery) => {
        const task = work.signal.tasks.find((t) => t.id === id);
        return task && earlierChanges(signals, work.signal, task);
      };
      const comments = work.tasks.some((t) => t.thread)
        ? await this.#repo.listComments()
        : [];
      const sent = work.tasks.map((t) => t.origin?.id ?? "");
      const withThread = (task: TaskDelivery): TaskDelivery => {
        const { thread } = task;
        // Replies that were sent together share what came before.
        const isFirst =
          work.tasks.find((t) => t.thread?.id === thread?.id) === task;
        const earlier =
          thread && isFirst && threadText(comments, thread.id, sent);
        return earlier ? { ...task, thread: { ...thread, earlier } } : task;
      };
      const ids = work.tasks.map((t) => t.id);
      let edits = false;
      for (const task of work.signal.tasks) {
        if (!ids.includes(task.id)) continue;
        edits ||= (await routing.assign(work.signal, task)).editsProjectFiles;
      }
      const left = edits ? await this.#takeLeftFiles(claimed) : undefined;
      if (!edits && !work.tasks.some((t) => kinds.has(kindOf(t)))) {
        return {
          ...work,
          tasks: work.tasks.map((task) => {
            const context = earlierOf(task);
            const known = withThread(task);
            return context ? { ...known, context } : known;
          }),
        };
      }
      await this.#host.changes?.remember(
        work.claimId,
        await this.#repo.currentInitiativeId(),
      );
      const records = await this.#records();
      const pages = await this.#repo.listPages();
      const tasks: TaskDelivery[] = [];
      for (const taken of work.tasks.map(withThread)) {
        const { origin } = taken;
        const handler = await this.#handler(origin);
        const needs = origin && handler?.needs?.(origin.id, records);
        const task: TaskDelivery = {
          ...taken,
          ...(needs?.dependencies.length
            ? { dependsOn: needs.dependencies.map((d) => d.id) }
            : {}),
          ...toldFields(handler, origin, records),
        };
        const origins = kinds.has(kindOf(task))
          ? await this.overview(kindOf(task))
          : [];
        const own = origins.find((s) => s.id === origin?.id);
        const context = [
          origin && handler?.background?.(origin.id, { records, pages }),
          own && contextText(own, origins),
          earlierOf(task),
          tasks.length === 0 ? left : undefined,
        ]
          .filter(Boolean)
          .join("\n\n");
        tasks.push(context ? { ...task, context } : task);
      }
      return { ...work, tasks };
    });
  }

  async #handler(origin: TaskOrigin | undefined) {
    const playbook = await this.#host.currentPlaybook();
    return playbook?.taskOrigins?.find((h) => h.kind === origin?.kind);
  }

  /** Why nobody needs a result for this origin any more, or null if somebody does. */
  async #withdrawnReason(
    origin: TaskOrigin | undefined,
  ): Promise<string | null> {
    if (!origin) return null;
    if (origin.kind === "comment") {
      const comment = await this.#repo.getComment(origin.id);
      if (!comment) return "The comment was deleted.";
      return comment.status === "resolved" ? "The comment was resolved." : null;
    }
    const handler = await this.#handler(origin);
    if (!handler || handler.wantsResult(origin.id, await this.#records())) {
      return null;
    }
    return (
      handler.withdrawnReason ?? "This is already done, on hold, or removed."
    );
  }

  /** Remembers what an operation saved, so that the next agent there hears about it. */
  async noteChanged(claimId: string, ids: readonly string[]): Promise<void> {
    await this.#addChanged(
      ids,
      (t) =>
        t.claimId === claimId && (t.status === "running" || !!t.keepsPlace),
    );
  }

  /** The same for the unfinished task of an origin, whoever ran the operation. */
  async noteSaved(origin: TaskOrigin, ids: readonly string[]): Promise<void> {
    await this.#addChanged(ids, await this.#unfinishedTaskOf(origin));
  }

  /** Remembers for that task what an operation reconciled, also without a change to it. */
  async noteAligned(
    origin: TaskOrigin,
    aligned: Readonly<Record<string, string>>,
  ): Promise<void> {
    if (Object.keys(aligned).length === 0) return;
    await this.#changeTasks(await this.#unfinishedTaskOf(origin), (t) => ({
      ...t,
      aligned: { ...t.aligned, ...aligned },
    }));
  }

  /** The tasks of this initiative, in the order in which they were sent. */
  async listTasks(): Promise<readonly Task[]> {
    const initiativeId = await this.#repo.currentInitiativeId();
    return (await this.#repo.listSignals()).flatMap((s) =>
      s.initiativeId === initiativeId ? s.tasks : [],
    );
  }

  async #unfinishedTaskOf({ kind, id }: TaskOrigin) {
    const initiativeId = await this.#repo.currentInitiativeId();
    return (t: Task, signal: Signal) =>
      signal.initiativeId === initiativeId &&
      t.origin?.kind === kind &&
      t.origin.id === id &&
      !isTaskFinal(t);
  }

  async #addChanged(
    ids: readonly string[],
    isFor: (task: Task, signal: Signal) => boolean,
  ): Promise<void> {
    if (ids.length === 0) return;
    await this.#changeTasks(isFor, (t) => ({
      ...t,
      changed: [...new Set([...(t.changed ?? []), ...ids])],
    }));
  }

  async #changeTasks(
    isFor: (task: Task, signal: Signal) => boolean,
    change: (task: Task) => Task,
  ): Promise<void> {
    let found = false;
    const signals = (await this.#repo.listSignals()).map((signal) => {
      if (!signal.tasks.some((t) => isFor(t, signal))) return signal;
      found = true;
      return withTasks(
        signal,
        signal.tasks.map((t) => (isFor(t, signal) ? change(t) : t)),
      );
    });
    if (found) await this.#repo.saveSignals(signals);
  }

  /** Stops an agent whose work was withdrawn, or given to another one, between two saves. */
  async assertHeld(claimId: string): Promise<void> {
    const signals = await this.#repo.listSignals();
    if (signals.some((s) => this.#holds(s, claimId))) return;
    const task = signals
      .flatMap((s) => s.tasks)
      .find((t) => t.claimId === claimId);
    if (!task) {
      throw new Error("You have no task, so you can read but not change this.");
    }
    throw new Error(
      `You no longer have this task${task.status === "closed" && task.summary ? `. ${task.summary}` : "."} Nothing was saved. Stop here.`,
    );
  }

  async #refresh(signals: readonly Signal[]): Promise<Signal[]> {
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
              : await this.#refreshTask(task),
          );
        }
        return refreshed;
      });
      const changed = next.some((t, i) => t !== tasks[i]);
      out.push(changed ? withTasks(signal, next) : signal);
    }
    await this.#afterChanges(out);
    return out;
  }

  /** What has to happen once tasks have ended. */
  async #afterChanges(signals: Signal[]): Promise<void> {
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
      const next = await this.#in(signal, async () => {
        const handler = await this.#handler({ kind, id });
        return handler?.afterSeries?.(id, await this.#records());
      }).catch(() => null); // The initiative is gone.
      if (!next) continue;
      const last = { ...next, origin: { kind: next.origin?.kind ?? kind, id } };
      signals.push(newSignal({ tasks: [last] }, signal.initiativeId));
      this.#host.notify("signal-emitted");
    }
  }

  /** Sends the tasks that a failed one leads to by itself. */
  async #followFailure(
    signals: Signal[],
    { initiativeId, signalTarget }: Signal,
    { origin, series }: Task,
  ): Promise<void> {
    if (!origin) return;
    const related = signals
      .filter((s) => s.initiativeId === initiativeId)
      .flatMap((s) => s.tasks)
      .filter((t) => t.origin?.kind === origin.kind);
    let next: readonly NewTask[] = [];
    await this.#host.inInitiative(initiativeId, async () => {
      const handler = await this.#handler(origin);
      if (!handler?.afterFailure) return;
      const records = await this.#records();
      await this.#save(async () => {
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
    signals.push(newSignal({ signalTarget, tasks }, initiativeId));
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
    const routing = await this.#routing(signals);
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
      await this.#settle(signals, now, open, {
        kind: "skipped",
        summary: `This needs "${reason}" first, which was not done.`,
        at: nowIso(),
      });
    }
  }

  async #routing(
    signals: readonly Signal[],
    now: number = Date.now(),
  ): Promise<TaskRouting> {
    return new TaskRouting({
      signals,
      now,
      active: await this.#repo.getActiveAgents(),
      external: await this.#repo.getExternalAgents(),
      load: (signal) =>
        this.#in(signal, async () => {
          const playbook = await this.#host.currentPlaybook();
          if (!playbook) return null;
          const handlers = playbook.taskOrigins?.filter((h) => h.needs) ?? [];
          const records = handlers.length > 0 ? await this.#records() : {};
          return {
            catalog: await this.#host.roles(),
            needsOf: (origin: TaskOrigin) =>
              handlers
                .find((h) => h.kind === origin.kind)
                ?.needs?.(origin.id, records) ?? null,
          };
        }).catch(() => null), // The initiative is on another branch.
    });
  }

  /** Tasks of this initiative that wait for a built-in agent, in the order in which they were sent. */
  async waitingForAgents(): Promise<readonly WaitingTask[]> {
    const signals = await this.#repo.listSignals();
    const routing = await this.#routing(signals);
    const initiativeId = await this.#repo.currentInitiativeId();
    const found: WaitingTask[] = [];
    for (const signal of signals) {
      if (signal.initiativeId !== initiativeId) continue;
      for (const task of signal.tasks) {
        if (task.status !== "ready" && task.status !== "waiting") continue;
        const assignment = await routing.assign(signal, task);
        if (!assignment.agent || !assignment.active) continue;
        const holdup =
          task.status === "ready"
            ? await routing.holdup(signal, task, assignment, {
                instance: task.instance,
              })
            : null;
        found.push({
          id: task.id,
          agent: assignment.agent,
          status: task.status,
          ...describeTask(task),
          ...(holdup ? { reason: holdup.reason } : {}),
        });
      }
    }
    return found;
  }

  /** Why tasks of this initiative cannot start yet. */
  async holdups(): Promise<
    Pick<InitiativeSnapshot, "taskHoldups" | "taskMissingRoles">
  > {
    const signals = await this.#repo.listSignals();
    const routing = await this.#routing(signals);
    const initiativeId = await this.#repo.currentInitiativeId();
    const reasons: Record<string, string> = {};
    const roles: Record<string, string> = {};
    for (const signal of signals) {
      if (signal.initiativeId !== initiativeId) continue;
      for (const task of signal.tasks) {
        if (!isTaskClaimable(task, Date.now())) continue;
        const reason = await routing.reasonToWait(signal, task);
        if (!reason) continue;
        reasons[task.id] = reason.reason;
        if (reason.missingRole) roles[task.id] = reason.missingRole;
      }
    }
    return {
      ...(Object.keys(reasons).length ? { taskHoldups: reasons } : {}),
      ...(Object.keys(roles).length ? { taskMissingRoles: roles } : {}),
    };
  }

  /**
   * Takes the project files for a claim that did not start with them, or gives them back.
   * Returns why it cannot have them yet, or null.
   */
  async setProjectPlace(
    claimId: string,
    take: boolean,
  ): Promise<string | null> {
    return this.#repo.runExclusive(async () => {
      const signals = [...(await this.#repo.listSignals())];
      const held = signals.find((s) => this.#holds(s, claimId));
      const own = held?.tasks.find(
        (t) => t.claimId === claimId && t.status === "running",
      );
      if (!held || !own) {
        throw new Error(`Claim "${claimId}" is no longer valid.`);
      }
      if (take) {
        const routing = await this.#routing(signals);
        const holdup = await routing.holdup(
          held,
          own,
          {
            agent: null,
            active: false,
            editsProjectFiles: true,
            freshContext: false,
            role: null,
            needs: null,
          },
          { instance: own.instance },
        );
        if (holdup?.kind === "project-files") return holdup.reason;
      }
      for (const [i, signal] of signals.entries()) {
        if (!this.#holds(signal, claimId)) continue;
        const tasks = signal.tasks.map((task): Task => {
          if (task.claimId !== claimId || task.status !== "running")
            return task;
          const { editsProjectFiles: _editsProjectFiles, ...rest } = task;
          return take ? { ...rest, editsProjectFiles: true } : rest;
        });
        signals[i] = withTasks(signal, tasks);
      }
      await this.#repo.saveSignals(signals);
      this.#host.notify("signal-updated");
      return null;
    });
  }

  /**
   * Takes the project files at the first change, for a task that did not start with them. `wait`
   * says who has them. `note` is what the agent has to know before it changes something.
   */
  async takeProjectFiles(claimId: string): Promise<{
    readonly wait?: string;
    readonly note?: string;
    /** Set if the claim has them already. */
    readonly had?: true;
  }> {
    const signals = await this.#repo.listSignals();
    const signal = signals.find((s) => this.#holds(s, claimId));
    const own = signal?.tasks.filter((t) => t.claimId === claimId) ?? [];
    if (own.some((t) => t.editsProjectFiles)) return { had: true };
    const expired = expiredEdits(signals, Date.now());
    const wait = await this.setProjectPlace(claimId, true);
    if (wait) return { wait };
    if (!signal) return {};
    const note = await this.#in(signal, async () => {
      const left = await this.#takeLeftFiles({
        signal,
        claimId,
        expired,
        tasks: own,
      });
      await this.#host.changes?.remember(
        claimId,
        await this.#repo.currentInitiativeId(),
      );
      return left;
    });
    return note ? { note } : {};
  }

  /** Call this when an instance has stopped working on tasks that no longer run. */
  async freePlaces(taskIds: readonly string[]): Promise<void> {
    const withdrawn = (await this.#repo.listSignals())
      .flatMap((s) => s.tasks)
      .find((t) => taskIds.includes(t.id) && t.keepsPlace && !t.leftFiles);
    const left =
      withdrawn?.editsProjectFiles && withdrawn.claimId
        ? await this.#leftFiles(withdrawn.claimId)
        : [];
    await this.#repo.runExclusive(async () => {
      const signals = [...(await this.#repo.listSignals())];
      this.#leave(signals, withdrawn ? [withdrawn.id] : [], left);
      this.#freePlaces(signals, (t) => taskIds.includes(t.id));
      await this.#repo.saveSignals(signals);
      this.#host.notify("signal-updated");
    });
  }

  /**
   * Call this when a new controller starts. Its instances can have the names of earlier ones, which
   * are gone together with their context and their places.
   */
  async forgetInstances(initiativeId: string): Promise<void> {
    const isOld = (s: Signal, t: Task) =>
      s.initiativeId === initiativeId &&
      t.instance !== undefined &&
      (t.keepsPlace || t.answerPending || t.status === "waiting");
    await this.#repo.runExclusive(async () => {
      const signals = await this.#repo.listSignals();
      if (!signals.some((s) => s.tasks.some((t) => isOld(s, t)))) return;
      await this.#repo.saveSignals(
        signals.map((s) => ({
          ...s,
          tasks: s.tasks.map((t) => {
            if (!isOld(s, t)) return t;
            const { keepsPlace: _place, instance: _gone, ...rest } = t;
            return rest;
          }),
        })),
      );
      this.#host.notify("signal-updated");
    });
  }

  #freePlaces(signals: Signal[], which: (task: Task) => boolean): void {
    for (const [i, signal] of signals.entries()) {
      if (!signal.tasks.some((t) => t.keepsPlace && which(t))) continue;
      signals[i] = {
        ...signal,
        tasks: signal.tasks.map((task) => {
          if (!which(task)) return task;
          const { keepsPlace: _keepsPlace, ...rest } = task;
          return rest;
        }),
      };
    }
  }

  async #refreshTask(task: Task): Promise<Task> {
    if (isTaskFinal(task)) return task;
    const withdrawn = await this.#withdrawnReason(task.origin);
    if (withdrawn) return closeTask(task, withdrawn);
    if (task.status !== "waiting" || !(await this.#canContinue(task))) {
      return task;
    }
    await this.#save(() =>
      this.#saveToOrigin(task.origin, { kind: "ready", at: nowIso() }),
    );
    const {
      waitingSince,
      waitsFor: _waitsFor,
      alsoWaitsFor: _alsoWaitsFor,
      waitingPages: _waitingPages,
      claimId: _claimId,
      ...rest
    } = task;
    const answered = (await this.#recordsOf(awaitedRecords(task))).map(
      ({ collection, id }) => ({ collection, id }),
    );
    const waited = Date.now() - Date.parse(waitingSince ?? nowIso());
    return {
      ...rest,
      status: "ready",
      waitedMs: (task.waitedMs ?? 0) + Math.max(0, waited),
      ...waitingFor(answered),
      ...(answered.length > 0 ? { answerPending: true } : {}),
    };
  }

  /**
   * Checks the record that tasks are about to wait for. Returns it if it is already settled, and
   * then withdraws a task that would report the same answer once more.
   */
  async #awaitRecord(
    signals: Signal[],
    open: readonly { readonly signal: Signal }[],
    ref: RecordRef,
  ): Promise<CollectionRecord | null> {
    let settled: CollectionRecord | null = null;
    for (const signal of new Set(open.map((o) => o.signal))) {
      settled = await this.#in(signal, async () => {
        const playbook = await this.#host.currentPlaybook();
        const record = await this.#record(ref);
        if (!record) {
          throw new Error(
            `Record "${ref.collection}/${ref.id}" not found, so nothing can wait for it. Nothing was changed.`,
          );
        }
        const support = awaitedRecordOf(playbook, ref.collection);
        if (!support) {
          throw new Error(
            "This Playbook does not say when a record of this collection is settled, so nothing can wait for it. Nothing was changed.",
          );
        }
        return isAwaitedRecordSettled(support, record) ? record : null;
      });
      if (!settled) continue;
      for (const [i, other] of signals.entries()) {
        if (other.initiativeId !== signal.initiativeId) continue;
        const tasks = other.tasks.map((task) =>
          task.status === "ready" && sameRecord(task.announces, ref)
            ? closeTask(task, "Delivered with the work that waited for it.")
            : task,
        );
        if (tasks.some((t, n) => t !== other.tasks[n])) {
          signals[i] = withTasks(other, tasks);
        }
      }
    }
    return settled;
  }

  /** Saves a result in the origins of the tasks, then in the tasks, and reports it. */
  async #settle(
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
    await this.#in(signal, async () => {
      await this.#host.assertWritable();
      const results = new Map<string, TaskResult>();
      await this.#save(async () => {
        for (const task of finished) {
          const resultFields = fieldsByTask?.get(task.id);
          // Finishing the whole signal can close a task without finishing its origin.
          const closes =
            wholeSignal &&
            (await this.#handler(task.origin))?.finishesWithSignal === false;
          const own: TaskResult = {
            ...result,
            taskId: task.id,
            ...(resultFields ? { resultFields } : {}),
            ...(closes ? { kind: "closed" } : {}),
          };
          results.set(task.id, own);
          await this.#saveToOrigin(task.origin, own, task.agent ?? "");
        }
      });
      const tasks = signal.tasks.map((task) => {
        const own = results.get(task.id);
        return own ? applyResult(task, own) : task;
      });
      signals[signals.indexOf(signal)] = withTasks(signal, tasks);

      await this.#report(signal, finished, result, results);
    });
  }

  /** Tells the user in the inbox what came of tasks. */
  async #report(
    signal: Signal,
    finished: readonly Task[],
    result: TaskResult,
    results: ReadonlyMap<string, TaskResult>,
  ): Promise<void> {
    const initiativeId = await this.#repo.currentInitiativeId();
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
          ? await this.#handler(task.origin)
          : undefined;
      const notice =
        task.origin &&
        handler?.inboxNotice?.(task.origin.id, await this.#records());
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
    const inbox = await this.#repo.listInbox();
    await this.#repo.saveInbox([...entries, ...inbox].slice(0, 50));
  }

  async #save(fn: () => Promise<void>): Promise<void> {
    const outer = this.#saving;
    this.#saving = true;
    try {
      await fn();
    } finally {
      this.#saving = outer;
    }
  }

  async #saveToOrigin(
    origin: TaskOrigin | undefined,
    result: TaskResult,
    /** Who worked on it, if this is their result. */
    handledBy?: string,
  ): Promise<void> {
    if (!origin) return;
    if (origin.kind === "comment") {
      const comment = await this.#repo.getComment(origin.id);
      if (comment) {
        await this.#repo.saveComment({
          ...applyToComment(comment, result),
          ...(handledBy === undefined ? {} : { handledBy }),
        });
      }
      return;
    }
    const handler = await this.#handler(origin);
    await handler?.saveResult(origin.id, result, {
      records: await this.#records(),
      upsertRecord: this.#host.upsertRecord,
    });
  }
}

/** What the agent of a task is told about the result fields that it has to report. */
function toldFields(
  handler: TaskOriginHandler | undefined,
  origin: TaskOrigin | undefined,
  records: CollectionRecordsMap,
): Pick<TaskDelivery, "resultFields"> {
  const told = origin
    ? (handler?.resultFields ?? []).flatMap((field) => {
        const text = field.tell(origin.id, records);
        return text ? [[field.name, text] as const] : [];
      })
    : [];
  return told.length > 0 ? { resultFields: Object.fromEntries(told) } : {};
}

function withShown(
  handler: TaskOriginHandler,
  origin: OriginOverview,
): OriginOverview {
  const { result } = origin;
  const shown = (handler.resultFields ?? []).flatMap((field) => {
    const value = result?.resultFields?.[field.name];
    return value === undefined ? [] : (field.show?.(value) ?? []);
  });
  return result && shown.length > 0
    ? { ...origin, result: { ...result, shown } }
    : origin;
}

function newSignal(
  input: {
    readonly signalTarget?: SignalTarget;
    readonly tasks: readonly NewTask[];
  },
  initiativeId: string,
): Signal {
  const id = makeId("sig");
  return withTasks({
    id,
    signalTarget: input.signalTarget ?? "workspace",
    initiativeId,
    createdAt: nowIso(),
    tasks: createTasks(id, input.tasks),
  });
}

/** Whether somebody already does, or is going to do, what this signal asks for. */
function isRequested(signals: readonly Signal[], signal: Signal): boolean {
  const origin = signal.tasks[0]?.origin;
  return signals.some(
    (s) =>
      s.initiativeId === signal.initiativeId &&
      s.tasks.some(
        (t) =>
          !isTaskFinal(t) &&
          t.origin?.kind === origin?.kind &&
          t.origin?.id === origin?.id,
      ),
  );
}

function chooseAgent<T extends NewTask>(task: T, agent: string | undefined): T {
  if (agent === undefined) return task;
  const { chosenAgent: _before, ...rest } = task;
  return (agent ? { ...rest, chosenAgent: agent } : rest) as T;
}

const shorten = (changes: DetectedChanges): ChangeList => ({
  files: changes.files.slice(0, MAX_LISTED),
  fileCount: changes.files.length,
  artifacts: changes.artifacts.slice(0, MAX_LISTED),
  size: changes.size,
});

function lostClaim(signal: Signal, claimId: string): Error {
  return new Error(
    `Claim "${claimId}" on signal "${signal.id}" is no longer valid (signal is ${signal.status}). Another agent may have it. Nothing was changed.`,
  );
}

const claimRanOut = (claimId: string): Error =>
  new Error(
    `Claim "${claimId}" ran out, so another agent can take the work. Nothing was changed. Renew the claim first. That works if nobody has taken the work yet.`,
  );

/** `answer` is the first one. Most tasks wait for a single record. */
const delivered = (
  records: readonly CollectionRecord[],
): Pick<TaskDelivery, "answer" | "answers"> => ({
  ...(records[0] ? { answer: records[0] } : {}),
  ...(records.length > 1 ? { answers: records } : {}),
});

/** Offers a task again. `left` are the files that its agent changed. */
function withoutClaim(task: Task, left: readonly string[]): Task {
  const {
    claimId: _id,
    claimExpiresAt: _expiry,
    editsProjectFiles,
    ...rest
  } = task;
  return {
    ...rest,
    status: "ready",
    ...(editsProjectFiles && left.length > 0 ? { leftFiles: left } : {}),
  };
}

function closeTask(task: Task, reason: string): Task {
  const { answerPending: _answerPending, ...rest } = task;
  return {
    ...rest,
    status: "closed",
    summary: reason,
    finishedAt: nowIso(),
    // Its agent does not know yet, and may still be changing files.
    ...(task.status === "running" ? { keepsPlace: true } : {}),
  };
}

function applyResult(task: Task, result: TaskResult): Task {
  const summary = result.summary ? { summary: result.summary } : {};
  switch (result.kind) {
    case "done":
    case "failed":
      return {
        ...task,
        ...summary,
        status: result.kind,
        finishedAt: result.at,
      };
    case "skipped":
      return {
        ...task,
        ...summary,
        status: "closed",
        skipped: true,
        finishedAt: result.at,
      };
    case "closed":
      return { ...task, ...summary, status: "closed", finishedAt: result.at };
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
