/** Saves what came of claimed tasks. */
import {
  awaitedRecordOf,
  awaitedRecords,
  type ChangeList,
  type CollectionRecord,
  DEFAULT_CLAIM_MS,
  isAwaitedRecordSettled,
  isTaskClaimable,
  isTaskFinal,
  type RecordRef,
  type ResultField,
  type ResultFieldValues,
  type Signal,
  type Task,
  type TaskOrigin,
  type TaskResult,
  type TaskResultKind,
  waitingFor,
  withTasks,
} from "../../../model/index.ts";
import { allDependencies } from "../origin-overview.ts";
import { delivered, readRecords } from "../records.ts";
import type { Senders } from "../senders.ts";
import {
  claimRanOut,
  closeTask,
  extendClaim,
  findSignal,
  findSignalOf,
  lostClaim,
  MAX_LISTED_FILES,
  nowIso,
  sameRecord,
  signalGone,
  workIn,
} from "../signal-rules.ts";
import type { FinishChanges } from "./ports/changes.ts";
import type { FinishHost } from "./ports/host.ts";
import type { FinishPlaces } from "./ports/places.ts";
import type { FinishRouting } from "./ports/routing.ts";
import type { FinishStore } from "./ports/store.ts";
import type { Settlement } from "./settlement.ts";

/** The next agent gets this without asking, so it has to stay short. */
const MAX_NEXT = 1000;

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

const HOW_FINISHED = {
  done: "Finished",
  failed: "Gave up",
  skipped: "Skipped",
  waiting: "Asked about",
} as const satisfies Record<FinishInput["result"], string>;

export class FinishTasks {
  readonly #store: FinishStore;
  readonly #host: FinishHost;
  readonly #routing: FinishRouting;
  readonly #places: FinishPlaces;
  readonly #settlement: Settlement;
  readonly #changes: FinishChanges | undefined;
  readonly #senders: Senders;

  constructor(ports: {
    readonly senders: Senders;
    readonly store: FinishStore;
    readonly host: FinishHost;
    readonly routing: FinishRouting;
    readonly places: FinishPlaces;
    readonly settlement: Settlement;
    readonly changes?: FinishChanges | undefined;
  }) {
    this.#store = ports.store;
    this.#host = ports.host;
    this.#routing = ports.routing;
    this.#places = ports.places;
    this.#settlement = ports.settlement;
    this.#changes = ports.changes;
    this.#senders = ports.senders;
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
    return this.#store.runExclusive(async () => {
      const signals = await this.#settlement.refresh(
        await this.#store.listSignals(),
      );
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
        await this.#senders.checkHolder(signal, claimId);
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
          await this.#settlement.settle(
            signals,
            signal,
            tasks.map((o) => o.task),
            outcome,
            { fieldsByTask },
          );
        }
        if (result === "failed" || result === "skipped") {
          this.#places.leave(
            signals,
            open.map((o) => o.task.id),
            detected?.changes.files ?? [],
          );
        }
        // This comes before the tasks that wait for these are closed.
        if (result === "failed") {
          for (const { signal, task } of open) {
            await this.#settlement.followFailure(signals, signal, task);
          }
        }
      }
      // The agent knows now that this work was withdrawn, so it no longer works on it.
      this.#places.freePlaces(signals, (t) =>
        withdrawn.some((w) => w.taskId === t.id),
      );
      // The agent is still there, so it keeps the tasks that depend on this one.
      extendClaim(signals, claimId, input.claimForMs ?? DEFAULT_CLAIM_MS);
      await this.#settlement.afterChanges(signals);
      await this.#store.saveSignals(signals);
      // Only once the results are saved, so that a failed change can be reported again.
      await this.#store.afterChange(() =>
        detected?.keep(open.map((o) => o.task.id)),
      );
      const own = open.map((o) => o.task);
      this.#host.notify(
        "signal-updated",
        own.length > 0 ? `${HOW_FINISHED[result]} ${workIn(own)}` : undefined,
      );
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
    return this.#store.runExclusive(async () => {
      const signals = await this.#settlement.refresh(
        await this.#store.listSignals(),
      );
      const signal = await this.#findFor(signals, signalId, claimId);
      if (claimId) await this.#senders.checkHolder(signal, claimId);
      const tasks = signal.tasks;
      const routing = await this.#routing.of(signals);
      const rest: Task[] = [];
      for (const t of tasks) {
        const assignment = await routing.assign(signal, t);
        const included =
          claimId !== undefined
            ? t.status === "running" && t.claimId === claimId
            : // Without a claim, this can only mean the work of an agent of the user.
              t.status === "running"
              ? !t.instance && this.#senders.isHeldByCaller(t)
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
        await this.#settlement.settle(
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
      await this.#settlement.afterChanges(signals);
      await this.#store.saveSignals(signals);
      this.#host.notify(
        "signal-updated",
        rest.length > 0 ? `Finished ${workIn(rest)}` : undefined,
      );
      return findSignal(signals, signalId);
    });
  }

  /** Validates what was reported and keeps the values accepted by each task's origin. */
  async #findings(
    open: readonly { readonly signal: Signal; readonly task: Task }[],
    { result, resultFields, about = [] }: FinishInput,
  ): Promise<ReadonlyMap<string, ResultFieldValues>> {
    const accepted = new Map<string, ResultFieldValues>();
    for (const { signal, task } of open) {
      const { origin } = task;
      await this.#host.inInitiative(signal.initiativeId, async () => {
        const handler = await this.#settlement.handler(origin);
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
            ? await readRecords(this.#store)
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
    const changes = this.#changes;
    const signal = (await this.#store.listSignals()).find((s) =>
      s.tasks.some((t) => t.id === taskIds[0] && t.claimId === claimId),
    );
    const task = signal?.tasks?.find((t) => t.id === taskIds[0]);
    if (!changes || !signal) return null;
    const { origin, editsProjectFiles } = task ?? {};
    return this.#host.inInitiative(signal.initiativeId, async () => {
      const handler = await this.#settlement.handler(origin);
      if (!(handler?.overview && result !== "skipped") && !editsProjectFiles) {
        return null;
      }
      const id = await this.#store.currentInitiativeId();
      return changes.detect(claimId, id, handler?.collection);
    });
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
      settled = await this.#host.inInitiative(signal.initiativeId, async () => {
        const playbook = await this.#host.currentPlaybook();
        const record = await this.#store.getRecord(ref.collection, ref.id);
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

  async #unfinishedTaskOf({ kind, id }: TaskOrigin) {
    const initiativeId = await this.#store.currentInitiativeId();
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
    const signals = (await this.#store.listSignals()).map((signal) => {
      if (!signal.tasks.some((t) => isFor(t, signal))) return signal;
      found = true;
      return withTasks(
        signal,
        signal.tasks.map((t) => (isFor(t, signal) ? change(t) : t)),
      );
    });
    if (found) await this.#store.saveSignals(signals);
  }

  /** A claim proves who has the work. Without one, the signal has to be from this initiative. */
  async #findFor(
    signals: readonly Signal[],
    id: string,
    claimId: string | undefined,
  ): Promise<Signal> {
    return claimId === undefined
      ? findSignalOf(signals, id, await this.#store.currentInitiativeId())
      : findSignal(signals, id);
  }
}

const shorten = (changes: Omit<ChangeList, "fileCount">): ChangeList => ({
  files: changes.files.slice(0, MAX_LISTED_FILES),
  fileCount: changes.files.length,
  artifacts: changes.artifacts.slice(0, MAX_LISTED_FILES),
  size: changes.size,
});
