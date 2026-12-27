import {
  type AgentCatalog,
  awaitedRecords,
  type ChangeList,
  type CheckResult,
  type CollectionRecord,
  type CollectionRecordsMap,
  type Comment,
  createTasks,
  DEFAULT_CLAIM_LEASE_MS,
  type InboxEntry,
  isTaskClaimable,
  isTaskFinal,
  MESSAGE_ACTION,
  type PlaybookBundle,
  type RecordRef,
  type Signal,
  type SignalItem,
  type SignalMode,
  type SignalTarget,
  type SourceOverview,
  type Task,
  type TaskDelivery,
  type TaskResult,
  type TaskResultKind,
  type TaskSource,
  taskSourceOf,
  updateTasks,
  waitingFor,
} from "../model/index.ts";
import { conversationText, threadFor, threadOfItem } from "./conversation.ts";
import { earlierChanges } from "./earlier-changes.ts";
import type { ChangeTracker, DetectedChanges } from "./ports/change-tracker.ts";
import type { WorkspaceRepository } from "./ports/workspace-repository.ts";
import { allDependencies, contextText } from "./source-overview.ts";
import {
  artifactOf,
  type Claimant,
  type InstanceClaimant,
  TaskRouting,
} from "./task-routing.ts";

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
  readonly repo: WorkspaceRepository;
  readonly changes?: ChangeTracker | undefined;
  readonly notify: (reason: string) => void;
  readonly inInitiative: <T>(id: string, fn: () => Promise<T>) => Promise<T>;
  /** What the Playbook of the current initiative adds to tasks, or null if it is not loaded. */
  readonly agents: () => Promise<AgentCatalog>;
  readonly currentPlaybook: () => Promise<Pick<
    PlaybookBundle,
    "isRecordSettled" | "taskSources"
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
  /** Only the items this agent has to work on. */
  readonly items: readonly TaskDelivery[];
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
  /** What the agent checked, by the number that the check has in the task. */
  readonly checks?: readonly {
    readonly number: number;
    readonly result: CheckResult["result"];
    readonly note?: string;
  }[];
  /** For a task that failed because of earlier work: the sources that have to be done again. */
  readonly about?: readonly string[];
  readonly waitsFor?: RecordRef;
  readonly alsoWaitsFor?: readonly RecordRef[];
  /** Pages that stay unfinished until the answer is there. */
  readonly waitingPages?: readonly string[];
  /** How long the claim on the remaining tasks lasts from now on. */
  readonly leaseMs?: number;
}

/** The next agent gets this without asking, so it has to stay short. */
const MAX_NEXT = 1000;
const MAX_LISTED = 30;

export interface WaitingTask {
  readonly id: string;
  readonly agent: string;
  readonly title: string;
  /** Where it comes from, such as "plan step". */
  readonly source: string;
  readonly status: "ready" | "waiting";
  /** Why it cannot start yet, even if an instance is free. */
  readonly reason?: string;
}

const MAX_TITLE = 100;
const INSTANCE_GONE = "The instance that had this message is gone.";

/** Only the instance that got a message knows what it is about, so nobody else can have it. */
const isLostMessage = (item: SignalItem | undefined, task: Task) =>
  item?.action === MESSAGE_ACTION &&
  !task.answerPending &&
  isTaskClaimable(task, Date.now());

/** Tasks that had the project files when their agent disappeared. */
const expiredEdits = (signals: readonly Signal[], now: number) =>
  signals.flatMap((s) =>
    (s.tasks ?? []).flatMap((t) =>
      t.status === "running" &&
      t.editsProjectFiles &&
      t.claimId &&
      isTaskClaimable(t, now)
        ? [{ claimId: t.claimId, initiativeId: s.initiativeId ?? "" }]
        : [],
    ),
  );

/** A short title for a task, and where it comes from. */
export function describeTask(item: SignalItem): {
  readonly title: string;
  readonly source: string;
} {
  const kind = taskSourceOf(item)?.kind ?? item.action;
  const label = item.target?.label;
  const text = item.message.trim().split("\n")[0] ?? "";
  // The target of a comment is what it is about, and not what somebody wants.
  const isComment = kind === "comment";
  const title = (isComment ? text : label) || text || kind;
  return {
    title: title.length > MAX_TITLE ? `${title.slice(0, MAX_TITLE)}…` : title,
    source: `${kind.replaceAll("-", " ")}${isComment && label ? ` on ${label}` : ""}`,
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
  /** Tasks whose source the user deleted or took care of. Their result was not saved. */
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

/** Hands out the work in signals and saves what came of it. Every method takes the write lock. */
export class SignalTasks {
  readonly #host: TaskHost;
  /** Set while results are saved, because saving them must not look like a change by the user. */
  #saving = false;

  constructor(host: TaskHost) {
    this.#host = host;
  }

  get #repo(): WorkspaceRepository {
    return this.#host.repo;
  }

  async emit(input: {
    readonly mode: SignalMode;
    readonly signalTarget?: SignalTarget;
    readonly items: readonly SignalItem[];
  }): Promise<Signal> {
    const signal = newSignal(input, await this.#repo.getActiveInitiativeId());
    await this.#repo.saveSignals([...(await this.#repo.listSignals()), signal]);
    this.#host.notify("signal-emitted");
    return signal;
  }

  /** Sends one request, unless its source already has an unfinished task. */
  async emitOnce(item: SignalItem): Promise<boolean> {
    const input = { mode: "single", items: [item] } as const;
    const signal = newSignal(input, await this.#repo.getActiveInitiativeId());
    if (isRequested(await this.#repo.listSignals(), signal)) return false;
    await this.emit(input);
    return true;
  }

  /** True if a task in this initiative continues once an agent receives this record. */
  async isAwaited(ref: RecordRef): Promise<boolean> {
    const initiativeId = await this.#repo.getActiveInitiativeId();
    return (await this.#repo.listSignals()).some(
      (s) =>
        s.initiativeId === initiativeId &&
        s.tasks?.some(
          (t) =>
            isAwaitedBy(t, ref) && (t.status === "waiting" || t.answerPending),
        ),
    );
  }

  /** The execution that the last task of a source belongs to, if that task was not done. */
  async openExecution({ kind, id }: TaskSource): Promise<string | undefined> {
    const initiativeId = await this.#repo.getActiveInitiativeId();
    for (const signal of (await this.#repo.listSignals()).toReversed()) {
      if (signal.initiativeId !== initiativeId) continue;
      const index = (signal.tasks ?? []).findIndex(
        (t) => t.source?.kind === kind && t.source.id === id,
      );
      if (index < 0) continue;
      return signal.tasks?.[index]?.status === "done"
        ? undefined
        : signal.items[index]?.execution;
    }
    return undefined;
  }

  /** Ids of the sources of this kind, in this initiative, that still have an unfinished task. */
  async unfinishedSources(kind: string): Promise<readonly string[]> {
    const initiativeId = await this.#repo.getActiveInitiativeId();
    return (await this.#repo.listSignals()).flatMap((s) =>
      s.initiativeId === initiativeId
        ? (s.tasks ?? []).flatMap((t) =>
            t.source?.kind === kind && !isTaskFinal(t) ? [t.source.id] : [],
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
    leaseMs: number = DEFAULT_CLAIM_LEASE_MS,
    onSkipped?: (initiativeId: string) => void,
    claimant?: Claimant,
    /** Only these tasks, for an instance that waits for an answer. */
    only?: readonly string[],
  ): Promise<{
    readonly work: ClaimedWork;
    readonly together: readonly ClaimedWork[];
  } | null> {
    const by = await this.#asSaved(claimant);
    // Listeners poll, so look before taking the write lock.
    const stored = await this.#repo.listSignals();
    if (!(await this.#hasWork(stored, target, by))) return null;

    const claimed = await this.#repo.runExclusive(async () => {
      const before = await this.#load();
      const signals = await this.#refresh(before);
      const now = Date.now();
      const routing = await this.#routing(signals, now);
      const claim = {
        claimId: makeId("clm"),
        claimExpiresAt: new Date(now + leaseMs).toISOString(),
      };
      const take = async (
        idx: number,
        wanted: ReadonlySet<number>,
      ): Promise<ClaimedWork> => {
        const signal = signals[idx] as Signal;
        const items: TaskDelivery[] = [];
        const tasks: Task[] = [];
        const expired = expiredEdits(signals, now);
        for (const [i, task] of (signal.tasks ?? []).entries()) {
          const item = signal.items[i];
          if (!item || !wanted.has(i)) {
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
          const assignment = await routing.assign(signal, i);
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
          items.push({
            ...item,
            taskId: task.id,
            ...delivered(answers),
          });
        }
        const next = updateTasks(
          // Keep the first pickup time so an abandoned claim does not skew latency.
          { ...signal, acknowledgedAt: signal.acknowledgedAt ?? nowIso() },
          tasks,
        );
        signals[idx] = next;
        return { signal: next, items, claimId: claim.claimId, expired };
      };
      /** The tasks of a signal that this agent gets now. */
      const choose = async (
        signal: Signal,
        waitsForAnswer?: (task: Task) => boolean,
      ): Promise<ReadonlySet<number>> => {
        const chosen: number[] = [];
        for (const [i, task] of (signal.tasks ?? []).entries()) {
          if (only && !only.includes(task.id)) continue;
          if (waitsForAnswer && !waitsForAnswer(task)) continue;
          if (!(await routing.mayTake(signal, i, by))) continue;
          chosen.push(i);
        }
        if (!by || "external" in by) return new Set(chosen);
        // A plan step is a task of its own. Comments that were sent together about one page, or
        // in one thread, stay together.
        const steps = new Set<number>();
        for (const i of chosen) {
          if ((await routing.assign(signal, i)).needs) steps.add(i);
        }
        const threadAt = (i: number) => threadOfItem(signal.items[i]) ?? "";
        const allowed = chosen.filter(
          (i) => !by.notThreads?.includes(threadAt(i)),
        );
        const first = allowed.find(
          (i) => !by.threads || by.threads.includes(threadAt(i)),
        );
        if (first === undefined) return new Set();
        if (steps.has(first)) return new Set([first]);
        const comments = allowed.filter((i) => !steps.has(i));
        // These wait for the same answer, so they continue together wherever they belong.
        if (only || waitsForAnswer) return new Set(comments);
        const artifact = artifactOf(signal.items[first]);
        return new Set(
          comments.filter(
            (i) =>
              i === first ||
              (artifact !== null && artifactOf(signal.items[i]) === artifact) ||
              (threadAt(i) !== "" && threadAt(i) === threadAt(first)),
          ),
        );
      };

      for (const [idx, signal] of signals.entries()) {
        if (target && signal.signalTarget !== target) continue;
        if (!signal.tasks?.some((t) => isTaskClaimable(t, now))) continue;
        const chosen = await choose(signal);
        if (chosen.size === 0) continue;
        if (!(await this.#in(signal, this.#host.currentPlaybook))) {
          onSkipped?.(signal.initiativeId ?? "");
          continue;
        }
        const answers = signal.tasks.flatMap((t, i) =>
          chosen.has(i) && t.answerPending ? awaitedRecords(t) : [],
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
    leaseMs: number,
    by: Pick<InstanceClaimant, "agent" | "instance">,
  ): Promise<ClaimedWork> {
    return this.#repo.runExclusive(async () => {
      const id = makeId("sig");
      const claimId = makeId("clm");
      const now = nowIso();
      const items: readonly SignalItem[] = [
        { action: MESSAGE_ACTION, message, agent: by.agent },
      ];
      const signal = updateTasks(
        {
          id,
          mode: "single",
          signalTarget: "workspace",
          initiativeId: await this.#repo.getActiveInitiativeId(),
          items,
          status: "pending",
          createdAt: now,
          acknowledgedAt: now,
        },
        createTasks(id, items).map((task) => ({
          ...task,
          status: "running",
          claimId,
          claimExpiresAt: new Date(Date.now() + leaseMs).toISOString(),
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
        items: items.map((item, i) => ({
          ...item,
          taskId: signal.tasks?.[i]?.id ?? "",
        })),
      };
    });
  }

  /** Why nobody waits for an answer for these tasks any longer, or null if they still wait. */
  async whyGone(taskIds: readonly string[]): Promise<string | null> {
    const tasks = (await this.#repo.listSignals())
      .flatMap((s) => s.tasks ?? [])
      .filter((t) => taskIds.includes(t.id));
    if (tasks.some((t) => t.status === "waiting" || t.status === "ready")) {
      return null;
    }
    return (
      tasks.find((t) => t.status === "closed")?.summary ??
      "Another agent has this task now."
    );
  }

  /** Extends a claim on everything it still holds. */
  async renew(
    signalId: string,
    claimId: string,
    leaseMs: number = DEFAULT_CLAIM_LEASE_MS,
  ): Promise<Signal> {
    return this.#repo.runExclusive(async () => {
      const signals = [...(await this.#repo.listSignals())];
      const signal = this.#find(signals, signalId);
      if (!this.#holds(signal, claimId)) throw lostClaim(signal, claimId);
      this.#extend(signals, claimId, leaseMs);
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
    const tasks = (await this.#repo.listSignals()).flatMap(
      (s) => s.tasks ?? [],
    );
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
      const signal = this.#find(signals, signalId);
      if (signal.status === "completed") {
        throw new Error(`Signal "${signalId}" is already completed`);
      }
      if (claimId !== undefined && !this.#holds(signal, claimId)) {
        throw lostClaim(signal, claimId);
      }
      const released = updateTasks(
        signal,
        (signal.tasks ?? []).map((task, i): Task => {
          if (task.status !== "running") return task;
          if (
            claimId === undefined ? task.instance : task.claimId !== claimId
          ) {
            return task;
          }
          const {
            claimId: _id,
            claimExpiresAt: _expiry,
            editsProjectFiles,
            ...rest
          } = task;
          const ready: Task = {
            ...rest,
            status: "ready",
            ...(editsProjectFiles && left.length > 0
              ? { leftFiles: left }
              : {}),
          };
          return isLostMessage(signal.items[i], ready)
            ? closeTask(ready, INSTANCE_GONE)
            : ready;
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
      const signals = await this.#refresh(await this.#load());
      const signal = this.#find(signals, signalId);
      const ready = (signal.tasks ?? []).filter(
        (t) => t.status === "ready" && (!taskId || t.id === taskId),
      );
      if (ready.length === 0 || (!taskId && signal.status !== "pending")) {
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

  /** Saves the same result for one or more tasks. */
  async finish(input: FinishInput): Promise<FinishOutcome> {
    const { claimId, result } = input;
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
      const signals = await this.#refresh(await this.#load());
      const withdrawn: { taskId: string; reason: string }[] = [];
      const open: { signal: Signal; task: Task }[] = [];
      for (const taskId of new Set(input.taskIds)) {
        const signal = signals.find((s) =>
          s.tasks?.some((t) => t.id === taskId),
        );
        const task = signal?.tasks?.find((t) => t.id === taskId);
        if (!signal || !task) throw new Error(`Task "${taskId}" not found`);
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
        } else {
          open.push({ signal, task });
        }
      }

      const found = await this.#findings(open, input);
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
        ...found,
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
          );
        }
        if (result === "failed" || result === "skipped") {
          this.#leave(
            signals,
            open.map((o) => o.task.id),
            detected?.changes.files ?? [],
          );
        }
      }
      // The agent knows now that this work was withdrawn, so it no longer works on it.
      this.#freePlaces(signals, (t) =>
        withdrawn.some((w) => w.taskId === t.id),
      );
      // The agent is still there, so it keeps the steps that depend on this one.
      this.#extend(signals, claimId, input.leaseMs ?? DEFAULT_CLAIM_LEASE_MS);
      await this.#afterChanges(signals);
      await this.#repo.saveSignals(signals);
      await detected?.keep(open.map((o) => o.task.id));
      this.#host.notify("signal-acknowledged");
      return {
        finished: isAnswered ? [] : open.map((o) => o.task.id),
        withdrawn,
        ...(isAnswered ? delivered(settled) : {}),
        remaining: signals.flatMap((s) =>
          (s.tasks ?? [])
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
  async acknowledge(
    signalId: string,
    summary: string,
    claimId?: string,
  ): Promise<Signal> {
    return this.#repo.runExclusive(async () => {
      const signals = await this.#refresh(await this.#load());
      const signal = this.#find(signals, signalId);
      const tasks = signal.tasks ?? [];
      const routing = await this.#routing(signals);
      const rest: Task[] = [];
      for (const [i, t] of tasks.entries()) {
        const assignment = await routing.assign(signal, i);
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
          true,
        );
      } else if (
        claimId !== undefined &&
        (signal.status === "pending" ||
          signal.status === "acknowledged" ||
          !tasks.some((t) => t.claimId === claimId))
      ) {
        throw lostClaim(signal, claimId);
      }
      await this.#afterChanges(signals);
      await this.#repo.saveSignals(signals);
      this.#host.notify("signal-acknowledged");
      return this.#find(signals, signalId);
    });
  }

  /** Gives a task that nobody started yet to another agent. An empty `agent` means Auto. */
  async chooseTaskAgent(
    signalId: string,
    taskId: string,
    agent: string,
  ): Promise<Signal> {
    return this.#repo.runExclusive(async () => {
      const signals = [...(await this.#repo.listSignals())];
      const signal = this.#find(signals, signalId);
      const index = signal.tasks?.findIndex((t) => t.id === taskId) ?? -1;
      const task = signal.tasks?.[index];
      if (!task || !isTaskClaimable(task, Date.now())) {
        throw new Error(
          "An agent already started this, or it is finished, so you cannot choose another one.",
        );
      }
      if ((await this.#routing(signals)).askerOf(signal, index)) {
        throw new Error(
          "The agent that asked gets the answer, because it knows what it is for.",
        );
      }
      const changed: Signal = {
        ...signal,
        items: signal.items.map((item, i) =>
          i === index ? chooseAgent(item, agent) : item,
        ),
      };
      signals[signals.indexOf(signal)] = changed;
      await this.#repo.saveSignals(signals);
      await this.#in(signal, async () => {
        if (task.source?.kind !== "comment") return;
        const comment = await this.#repo.getComment(task.source.id);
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
      const signal = this.#find(signals, signalId);
      const again = (signal.tasks ?? []).filter(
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
        const items: SignalItem[] = [];
        const sent: Task[] = [];
        let missing: string | undefined;
        for (const task of again) {
          const item = signal.items[signal.tasks?.indexOf(task) ?? -1];
          if (!item || (await this.#withdrawnReason(task.source))) continue;
          if (task.source) {
            const busy = await this.unfinishedSources(task.source.kind);
            if (busy.includes(task.source.id)) continue;
            const needs = (await this.#handler(task.source))?.needs?.(
              task.source.id,
              await this.#records(),
            );
            const first = needs?.dependencies.find(
              (d) =>
                !d.done &&
                !busy.includes(d.id) &&
                !again.some((t) => t.source?.id === d.id),
            );
            if (first) {
              missing ??= first.title;
              continue;
            }
          }
          items.push(chooseAgent(item, agent));
          sent.push(task);
        }
        if (items.length === 0) {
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
          mode: items.length === 1 ? "single" : "batch",
          signalTarget: signal.signalTarget,
          items,
        });
        await this.#save(async () => {
          for (const task of sent) {
            await this.#saveToSource(task.source, {
              kind: "ready",
              at: nowIso(),
            });
            if (task.source?.kind !== "comment") continue;
            const comment = await this.#repo.getComment(task.source.id);
            if (comment) {
              await this.#repo.saveComment({ ...comment, signalId: next.id });
            }
          }
        });
        const latest = [...(await this.#repo.listSignals())];
        const idx = latest.findIndex((s) => s.id === signalId);
        latest[idx] = updateTasks(
          signal,
          (signal.tasks ?? []).map((t) =>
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
      const busy = await this.unfinishedSources("comment");
      if (!comment.unfinished || busy.includes(commentId)) {
        throw new Error("An agent can still finish this comment.");
      }
      for (const signal of await this.#repo.listSignals()) {
        const task = signal.tasks?.find(
          (t) =>
            t.source?.kind === "comment" &&
            t.source.id === commentId &&
            (t.status === "failed" || t.skipped) &&
            !t.sentAgainAs,
        );
        if (task) return this.sendAgain(signal.id, [task.id], agent);
      }
      const { unfinished: _unfinished, ...open } = comment;
      const signal = await this.emit({
        mode: "single",
        signalTarget: comment.context?.selfDev ? "self-dev" : "workspace",
        items: [
          chooseAgent(
            {
              action: "comment",
              phase: comment.phase,
              target: comment.target,
              message: comment.body,
              ...(comment.agent ? { agent: comment.agent } : {}),
              ...threadFor(await this.#repo.listComments(), comment),
              metadata: { commentId, commentStatus: "sent" },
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
   * Applies changes the user made to the sources of unfinished work: withdrawn work closes, and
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

  /**
   * Finds the initiative of a signal that was sent before signals recorded it: the one that has
   * its comment, or else the open one.
   */
  async initiativeOf(signal: Signal): Promise<string> {
    if (signal.initiativeId) return signal.initiativeId;
    const commentIds = (signal.tasks ?? []).flatMap((t) =>
      t.source?.kind === "comment" ? [t.source.id] : [],
    );
    for (const { id } of await this.#repo.listInitiatives()) {
      for (const commentId of commentIds) {
        const comment = await this.#repo.runInInitiative(id, () =>
          this.#repo.getComment(commentId),
        );
        if (comment) return id;
      }
    }
    return this.#repo.getOpenInitiativeId();
  }

  async #in<T>(signal: Signal, fn: () => Promise<T>): Promise<T> {
    return this.#host.inInitiative(await this.initiativeOf(signal), fn);
  }

  /**
   * Reads the signals after opening every initiative that has unfinished work. Opening one can
   * migrate it, which can send a signal that a later save must not overwrite.
   */
  async #load(): Promise<readonly Signal[]> {
    const known = new Set(
      (await this.#repo.listInitiatives()).map((i) => i.id),
    );
    const opened = new Set<string>();
    for (const signal of await this.#repo.listSignals()) {
      if (signal.tasks?.every(isTaskFinal)) continue;
      const id = await this.initiativeOf(signal);
      if (opened.has(id) || !known.has(id)) continue;
      opened.add(id);
      await this.#host.inInitiative(id, async () => {
        if (await this.#host.currentPlaybook())
          await this.#host.assertWritable();
      });
    }
    return this.#repo.listSignals();
  }

  #find(signals: readonly Signal[], id: string): Signal {
    const signal = signals.find((s) => s.id === id);
    if (!signal) throw new Error(`Signal "${id}" not found`);
    return signal;
  }

  #holds(signal: Signal, claimId: string): boolean {
    return (signal.tasks ?? []).some(
      (t) => t.status === "running" && t.claimId === claimId,
    );
  }

  /** Renews everything a claim holds, and never shortens it. */
  #extend(signals: Signal[], claimId: string, leaseMs: number): void {
    const until = new Date(Date.now() + leaseMs).toISOString();
    for (const [i, signal] of signals.entries()) {
      if (!this.#holds(signal, claimId)) continue;
      signals[i] = updateTasks(
        signal,
        (signal.tasks ?? []).map((t) =>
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
    const { capabilities: _said, ...rest } = by;
    return {
      ...rest,
      ...(saved.capabilities ? { capabilities: saved.capabilities } : {}),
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
      for (const [i, task] of (signal.tasks ?? []).entries()) {
        if (await routing.mayTake(signal, i, by)) return true;
        // Nobody can start this, so somebody has to close it.
        if (await routing.unreachable(signal, i)) return true;
        if (task.status !== "waiting") continue;
        const continues = await this.#in(signal, () =>
          this.#canContinue(task),
        ).catch(() => true); // Its initiative is gone, so refreshing closes it.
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
    return records.every((r) => Boolean(playbook.isRecordSettled?.(r)));
  }

  async #records(): Promise<CollectionRecordsMap> {
    const map: Record<string, readonly CollectionRecord[]> = {};
    for (const name of await this.#repo.listCollectionNames()) {
      map[name] = await this.#repo.listRecords(name);
    }
    return map;
  }

  /** What an agent reports about the checks and about earlier work, if that makes sense. */
  async #findings(
    open: readonly { readonly signal: Signal; readonly task: Task }[],
    { result, checks = [], about = [] }: FinishInput,
  ): Promise<Pick<TaskResult, "checks" | "about">> {
    const found: { checks?: readonly CheckResult[]; about?: string[] } = {};
    for (const { signal, task } of open) {
      const { source } = task;
      await this.#in(signal, async () => {
        const handler = await this.#handler(source);
        const records = handler ? await this.#records() : {};
        const wanted =
          (source && handler?.needs?.(source.id, records).checks) || [];
        if (wanted.length > 0 && result !== "waiting") {
          if (open.length > 1 && checks.length > 0) {
            throw new Error(
              "Finish tasks with checks one by one, because the numbers of the checks belong to one task. Nothing was changed.",
            );
          }
          // Nobody tried a skipped task, so nothing is known about its checks.
          if (result !== "skipped") {
            found.checks = wanted.map((check, i) => {
              const own = checks.findLast((c) => c.number === i + 1);
              return {
                check,
                result: own?.result ?? "not-run",
                ...(own?.note ? { note: own.note } : {}),
              };
            });
          }
        }
        const unknown = checks.find(
          (c) => c.number < 1 || c.number > wanted.length,
        );
        if (unknown) {
          throw new Error(
            `The task has no check ${unknown.number}. Nothing was changed.`,
          );
        }
        if (about.length === 0) return;
        if (result !== "failed") {
          throw new Error(
            "Only a failed task can say what has to be done again. Nothing was changed.",
          );
        }
        const sources = handler?.overview?.(records) ?? [];
        for (const id of about) {
          const other = sources.find((s) => s.id === id);
          if (!other || !source || id === source.id) {
            throw new Error(
              `There is no other step "${id}" that this could be about. Nothing was changed.`,
            );
          }
          if (allDependencies(other, sources).has(source.id)) {
            throw new Error(
              `"${other.title}" comes after this step, so it cannot be done again before it. Nothing was changed.`,
            );
          }
        }
        found.about = [...new Set(about)];
      });
    }
    const failed = found.checks?.find((c) => c.result === "failed");
    if (failed && result === "done") {
      throw new Error(
        `This check failed: ${failed.check}. So the task is not done. Fix it and check again, or finish the task as failed. Nothing was changed.`,
      );
    }
    return found;
  }

  /** What changed since the claim, for work that others can read about. */
  async #detect({ claimId, result, taskIds }: FinishInput) {
    if (result === "waiting") return null;
    const { changes } = this.#host;
    const signal = (await this.#repo.listSignals()).find((s) =>
      s.tasks?.some((t) => t.id === taskIds[0] && t.claimId === claimId),
    );
    const task = signal?.tasks?.find((t) => t.id === taskIds[0]);
    if (!changes || !signal) return null;
    const { source, editsProjectFiles } = task ?? {};
    return this.#in(signal, async () => {
      const handler = await this.#handler(source);
      if (!(handler?.overview && result !== "skipped") && !editsProjectFiles) {
        return null;
      }
      const id = await this.#repo.getActiveInitiativeId();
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
      s.tasks?.some((t) => t.claimId === claimId && t.editsProjectFiles),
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
      if (!signal.tasks?.some((t) => taskIds.includes(t.id))) continue;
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
      const own = work.items.map((i) => i.taskId);
      const sources = work.items.map((i) => taskSourceOf(i));
      const signals = [...(await this.#repo.listSignals())];
      let found = false;
      for (const [i, signal] of signals.entries()) {
        const tasks = signal.tasks?.map((task): Task => {
          const { leftFiles, ...rest } = task;
          if (!leftFiles) return task;
          const again =
            own.includes(task.id) ||
            (signal.initiativeId === work.signal.initiativeId &&
              sources.some(
                (s) =>
                  s && s.kind === task.source?.kind && s.id === task.source.id,
              ));
          if (task.leftFilesTold && !again) return task;
          for (const f of leftFiles) files.add(f);
          found = true;
          return own.includes(task.id)
            ? rest
            : { ...task, leftFilesTold: true };
        });
        if (tasks) signals[i] = { ...signal, tasks };
      }
      if (found) await this.#repo.saveSignals(signals);
    });
    if (files.size === 0) return undefined;
    return [
      "An earlier task ended before it was done. It left changes in these files of the project, and nothing was reverted. Look at them before you edit.",
      ...[...files].slice(0, MAX_LISTED).map((f) => `- ${f}`),
    ].join("\n");
  }

  /** The sources of a kind that agents can read about, or of all kinds, in this initiative. */
  async overview(kind?: string): Promise<readonly SourceOverview[]> {
    const initiativeId = await this.#repo.getActiveInitiativeId();
    const running = new Set(
      (await this.#repo.listSignals())
        .filter((s) => s.initiativeId === initiativeId)
        .flatMap((s) => s.tasks ?? [])
        .filter((t) => t.status === "running" && t.source)
        .map((t) => `${t.source?.kind} ${t.source?.id}`),
    );
    const playbook = await this.#host.currentPlaybook();
    const records = await this.#records();
    return (playbook?.taskSources ?? [])
      .filter((h) => !kind || h.kind === kind)
      .flatMap((h) =>
        (h.overview?.(records) ?? []).map((s) =>
          running.has(`${h.kind} ${s.id}`) ? { ...s, status: "running" } : s,
        ),
      );
  }

  /** Remembers where claimed work starts, and adds what the agent has to know about others. */
  async prepare(claimed: ClaimedWork): Promise<ClaimedWork> {
    const { expired: _expired, ...work } = claimed;
    return this.#in(work.signal, async () => {
      const playbook = await this.#host.currentPlaybook();
      const kinds = new Set(
        playbook?.taskSources?.flatMap((h) => (h.overview ? [h.kind] : [])),
      );
      const kindOf = (item: TaskDelivery) =>
        taskSourceOf(item)?.kind ?? "comment";
      const signals = await this.#repo.listSignals();
      const routing = await this.#routing(signals);
      const earlierOf = (item: TaskDelivery) => {
        const { tasks = [] } = work.signal;
        const index = tasks.findIndex((t) => t.id === item.taskId);
        return earlierChanges(signals, work.signal, index);
      };
      const comments = work.items.some((i) => i.thread)
        ? await this.#repo.listComments()
        : [];
      const sent = work.items.map((i) => String(i.metadata?.commentId));
      const withConversation = (item: TaskDelivery): TaskDelivery => {
        const { thread } = item;
        // Replies that were sent together share what came before.
        const isFirst =
          work.items.find((i) => i.thread?.id === thread?.id) === item;
        const conversation =
          thread && isFirst && conversationText(comments, thread.id, sent);
        return conversation ? { ...item, conversation } : item;
      };
      const ids = work.items.map((i) => i.taskId);
      let edits = false;
      for (const [i, task] of (work.signal.tasks ?? []).entries()) {
        if (!ids.includes(task.id)) continue;
        edits ||= (await routing.assign(work.signal, i)).editsProjectFiles;
      }
      const left = edits ? await this.#takeLeftFiles(claimed) : undefined;
      if (!edits && !work.items.some((item) => kinds.has(kindOf(item)))) {
        return {
          ...work,
          items: work.items.map((item) => {
            const context = earlierOf(item);
            return withConversation(context ? { ...item, context } : item);
          }),
        };
      }
      await this.#host.changes?.remember(
        work.claimId,
        await this.#repo.getActiveInitiativeId(),
      );
      const records = await this.#records();
      const items: TaskDelivery[] = [];
      for (const delivered of work.items.map(withConversation)) {
        const source = taskSourceOf(delivered);
        const needs =
          source && (await this.#handler(source))?.needs?.(source.id, records);
        const item: TaskDelivery = {
          ...delivered,
          ...(needs?.dependencies.length
            ? { dependsOn: needs.dependencies.map((d) => d.id) }
            : {}),
          ...(needs?.checks?.length ? { checks: needs.checks } : {}),
        };
        const sources = kinds.has(kindOf(item))
          ? await this.overview(kindOf(item))
          : [];
        const own = sources.find((s) => s.id === taskSourceOf(item)?.id);
        const context = [
          own && contextText(own, sources),
          earlierOf(item),
          items.length === 0 ? left : undefined,
        ]
          .filter(Boolean)
          .join("\n\n");
        items.push(context ? { ...item, context } : item);
      }
      return { ...work, items };
    });
  }

  async #handler(source: TaskSource | undefined) {
    const playbook = await this.#host.currentPlaybook();
    return playbook?.taskSources?.find((h) => h.kind === source?.kind);
  }

  /** Why nobody needs a result for this source any more, or null if somebody does. */
  async #withdrawnReason(
    source: TaskSource | undefined,
  ): Promise<string | null> {
    if (!source) return null;
    if (source.kind === "comment") {
      const comment = await this.#repo.getComment(source.id);
      if (!comment) return "The comment was deleted.";
      return comment.status === "resolved" ? "The comment was resolved." : null;
    }
    const handler = await this.#handler(source);
    if (!handler || handler.wantsResult(source.id, await this.#records())) {
      return null;
    }
    return (
      handler.withdrawnReason ?? "This is already done, on hold, or removed."
    );
  }

  /** Remembers what an operation saved, so that the next agent there hears about it. */
  async noteChanged(claimId: string, ids: readonly string[]): Promise<void> {
    if (ids.length === 0) return;
    const signals = (await this.#repo.listSignals()).map((signal) =>
      signal.tasks?.some((t) => t.claimId === claimId)
        ? updateTasks(
            signal,
            signal.tasks.map((t) =>
              t.claimId === claimId && (t.status === "running" || t.keepsPlace)
                ? {
                    ...t,
                    changed: [...new Set([...(t.changed ?? []), ...ids])],
                  }
                : t,
            ),
          )
        : signal,
    );
    await this.#repo.saveSignals(signals);
  }

  /** Stops an agent whose work was withdrawn, or given to another one, between two saves. */
  async assertHeld(claimId: string): Promise<void> {
    const signals = await this.#repo.listSignals();
    if (signals.some((s) => this.#holds(s, claimId))) return;
    const task = signals
      .flatMap((s) => s.tasks ?? [])
      .find((t) => t.claimId === claimId);
    if (!task) {
      throw new Error("You have no task, so you can read but not change this.");
    }
    throw new Error(
      `You no longer have this task${task.status === "closed" && task.summary ? `. ${task.summary}` : "."} Nothing was saved. Stop here.`,
    );
  }

  /** The request that takes over from work whose source has changed. */
  async #replacement(
    { source }: Task,
    agent: string | undefined,
  ): Promise<SignalItem | null> {
    if (!source) return null;
    const handler = await this.#handler(source);
    const next = handler?.replacement?.(source.id, await this.#records());
    return next ? chooseAgent(next, agent) : null;
  }

  async #refresh(signals: readonly Signal[]): Promise<Signal[]> {
    const known = new Set(
      (await this.#repo.listInitiatives()).map((i) => i.id),
    );
    const out: Signal[] = [];
    const replacements: Signal[] = [];
    for (const signal of signals) {
      const tasks = signal.tasks ?? [];
      if (tasks.every(isTaskFinal)) {
        out.push(signal);
        continue;
      }
      const initiativeId = await this.initiativeOf(signal);
      const next = known.has(initiativeId)
        ? await this.#host.inInitiative(initiativeId, async () => {
            if (!(await this.#host.currentPlaybook())) return tasks;
            const refreshed: Task[] = [];
            for (const [i, task] of tasks.entries()) {
              const next = isLostMessage(signal.items[i], task)
                ? closeTask(task, INSTANCE_GONE)
                : await this.#refreshTask(task);
              refreshed.push(next);
              if (next === task || next.status !== "closed") continue;
              const item = await this.#replacement(
                task,
                signal.items[i]?.agent,
              );
              if (item) {
                replacements.push(
                  newSignal({ mode: "single", items: [item] }, initiativeId),
                );
              }
            }
            return refreshed;
          })
        : tasks.map((t) =>
            isTaskFinal(t) ? t : closeTask(t, "The initiative was deleted."),
          );
      const changed =
        signal.initiativeId !== initiativeId ||
        next.some((t, i) => t !== tasks[i]);
      out.push(
        changed ? updateTasks({ ...signal, initiativeId }, next) : signal,
      );
    }
    for (const signal of replacements) {
      if (!isRequested(out, signal)) out.push(signal);
    }
    await this.#afterChanges(out);
    return out;
  }

  /** What has to happen once tasks have ended. */
  async #afterChanges(signals: Signal[]): Promise<void> {
    await this.#skipUnreachable(signals);
    await this.#endExecutions(signals);
  }

  /** Sends the last task of each execution that several agents shared and that is over now. */
  async #endExecutions(signals: Signal[]): Promise<void> {
    const executions = new Map<
      string,
      { signal: Signal; tasks: Task[]; kind: string }
    >();
    for (const signal of signals) {
      for (const [i, task] of (signal.tasks ?? []).entries()) {
        const id = signal.items[i]?.execution;
        if (!id || !task.source) continue;
        const known = executions.get(id);
        executions.set(id, {
          signal,
          kind: task.source.kind,
          tasks: [...(known?.tasks ?? []), task],
        });
      }
    }
    for (const [id, { signal, tasks, kind }] of executions) {
      if (!tasks.every(isTaskFinal)) continue;
      // An external agent that did all of it knows itself that this is the end.
      const agents = new Set(
        tasks.filter((t) => t.claimId || t.agent).map((t) => t.agent),
      );
      if (agents.size < 2 && !tasks.some((t) => t.instance)) continue;
      const earlier = signals.filter((s) =>
        s.tasks?.some((t) => t.source?.id === id),
      );
      // One that nobody started yet will see everything.
      if (earlier.some((s) => s.tasks?.some((t) => t.status === "ready"))) {
        continue;
      }
      const last = earlier.at(-1)?.createdAt ?? "";
      if (!tasks.some((t) => t.claimId && (t.finishedAt ?? "") > last)) {
        continue;
      }
      const next = await this.#in(signal, async () => {
        const handler = await this.#handler({ kind, id });
        return handler?.afterExecution?.(id, await this.#records());
      }).catch(() => null); // The initiative is gone.
      if (!next) continue;
      const item = { ...next, source: { kind: next.source?.kind ?? kind, id } };
      signals.push(
        newSignal({ mode: "single", items: [item] }, signal.initiativeId ?? ""),
      );
      this.#host.notify("signal-emitted");
    }
  }

  /** Closes tasks that wait for a source that nobody is going to do. */
  async #skipUnreachable(signals: Signal[]): Promise<void> {
    const routing = await this.#routing(signals);
    const found: { signal: Signal; task: Task; reason: string }[] = [];
    for (const signal of signals) {
      for (const [i, task] of (signal.tasks ?? []).entries()) {
        const title = await routing.unreachable(signal, i);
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
          const handlers = playbook.taskSources?.filter((h) => h.needs) ?? [];
          const records = handlers.length > 0 ? await this.#records() : {};
          return {
            catalog: await this.#host.agents(),
            needsOf: (source: TaskSource) =>
              handlers
                .find((h) => h.kind === source.kind)
                ?.needs?.(source.id, records) ?? null,
          };
        }).catch(() => null), // The initiative is gone, so refreshing closes its tasks.
    });
  }

  /** Tasks of this initiative that wait for a built-in agent, in the order of the requests. */
  async waitingForAgents(): Promise<readonly WaitingTask[]> {
    const signals = await this.#repo.listSignals();
    const routing = await this.#routing(signals);
    const initiativeId = await this.#repo.getActiveInitiativeId();
    const found: WaitingTask[] = [];
    for (const signal of signals) {
      if (signal.initiativeId !== initiativeId) continue;
      for (const [i, task] of (signal.tasks ?? []).entries()) {
        const item = signal.items[i];
        if (!item || (task.status !== "ready" && task.status !== "waiting")) {
          continue;
        }
        const assignment = await routing.assign(signal, i);
        if (!assignment.agent || !assignment.active) continue;
        const holdup =
          task.status === "ready"
            ? await routing.holdup(signal, i, assignment, {
                instance: task.instance,
              })
            : null;
        found.push({
          id: task.id,
          agent: assignment.agent,
          status: task.status,
          ...describeTask(item),
          ...(holdup ? { reason: holdup.reason } : {}),
        });
      }
    }
    return found;
  }

  /** Why tasks of this initiative cannot start yet. */
  async holdups(): Promise<Readonly<Record<string, string>>> {
    const signals = await this.#repo.listSignals();
    const routing = await this.#routing(signals);
    const initiativeId = await this.#repo.getActiveInitiativeId();
    const reasons: Record<string, string> = {};
    for (const signal of signals) {
      if (signal.initiativeId !== initiativeId) continue;
      for (const [i, task] of (signal.tasks ?? []).entries()) {
        if (!isTaskClaimable(task, Date.now())) continue;
        const reason = await routing.reasonToWait(signal, i);
        if (reason) reasons[task.id] = reason;
      }
    }
    return reasons;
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
      const index = held?.tasks?.findIndex(
        (t) => t.claimId === claimId && t.status === "running",
      );
      if (!held || index === undefined) {
        throw new Error(`Claim "${claimId}" is no longer valid.`);
      }
      if (take) {
        const routing = await this.#routing(signals);
        const holdup = await routing.holdup(
          held,
          index,
          {
            agent: null,
            active: false,
            editsProjectFiles: true,
            oneOf: null,
            needs: null,
          },
          { instance: held.tasks?.[index]?.instance },
        );
        if (holdup?.kind === "project-files") return holdup.reason;
      }
      for (const [i, signal] of signals.entries()) {
        if (!this.#holds(signal, claimId)) continue;
        const tasks = (signal.tasks ?? []).map((task): Task => {
          if (task.claimId !== claimId || task.status !== "running")
            return task;
          const { editsProjectFiles: _editsProjectFiles, ...rest } = task;
          return take ? { ...rest, editsProjectFiles: true } : rest;
        });
        signals[i] = updateTasks(signal, tasks);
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
    const own = signal?.tasks?.filter((t) => t.claimId === claimId) ?? [];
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
        items: signal.items.flatMap((item, i) => {
          const task = signal.tasks?.[i];
          return task?.claimId === claimId
            ? [{ ...item, taskId: task.id }]
            : [];
        }),
      });
      await this.#host.changes?.remember(
        claimId,
        await this.#repo.getActiveInitiativeId(),
      );
      return left;
    });
    return note ? { note } : {};
  }

  /** Call this when an instance has stopped working on tasks that no longer run. */
  async freePlaces(taskIds: readonly string[]): Promise<void> {
    const withdrawn = (await this.#repo.listSignals())
      .flatMap((s) => s.tasks ?? [])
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
      if (!signals.some((s) => s.tasks?.some((t) => isOld(s, t)))) return;
      await this.#repo.saveSignals(
        signals.map((s) => ({
          ...s,
          ...(s.tasks
            ? {
                tasks: s.tasks.map((t) => {
                  if (!isOld(s, t)) return t;
                  const { keepsPlace: _place, instance: _gone, ...rest } = t;
                  return rest;
                }),
              }
            : {}),
        })),
      );
      this.#host.notify("signal-updated");
    });
  }

  #freePlaces(signals: Signal[], which: (task: Task) => boolean): void {
    for (const [i, signal] of signals.entries()) {
      if (!signal.tasks?.some((t) => t.keepsPlace && which(t))) continue;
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
    const withdrawn = await this.#withdrawnReason(task.source);
    if (withdrawn) return closeTask(task, withdrawn);
    if (task.status !== "waiting" || !(await this.#canContinue(task))) {
      return task;
    }
    await this.#save(() =>
      this.#saveToSource(task.source, { kind: "ready", at: nowIso() }),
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
   * then withdraws a request that would report the same answer once more.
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
        if (!playbook?.isRecordSettled) {
          throw new Error(
            "This Playbook does not say when a record is settled, so nothing can wait for one. Nothing was changed.",
          );
        }
        return playbook.isRecordSettled(record) ? record : null;
      });
      if (!settled) continue;
      for (const [i, other] of signals.entries()) {
        if (other.initiativeId !== signal.initiativeId) continue;
        const tasks = (other.tasks ?? []).map((task, n) => {
          const announced = other.items[n]?.announces;
          return task.status === "ready" && sameRecord(announced, ref)
            ? closeTask(task, "Delivered with the work that waited for it.")
            : task;
        });
        if (tasks.some((t, n) => t !== other.tasks?.[n])) {
          signals[i] = updateTasks(other, tasks);
        }
      }
    }
    return settled;
  }

  /** Saves a result in the sources of the tasks, then in the tasks, and reports it. */
  async #settle(
    signals: Signal[],
    signal: Signal,
    finished: readonly Task[],
    result: TaskResult,
    wholeSignal = false,
  ): Promise<void> {
    await this.#in(signal, async () => {
      await this.#host.assertWritable();
      const results = new Map<string, TaskResult>();
      await this.#save(async () => {
        for (const task of finished) {
          const handler = await this.#handler(task.source);
          // An acknowledgment covers the whole signal, which says nothing about one plan step.
          const own: TaskResult = {
            ...result,
            taskId: task.id,
            ...(wholeSignal && handler?.ackMeansDone === false
              ? { kind: "closed" }
              : {}),
          };
          results.set(task.id, own);
          await this.#saveToSource(task.source, own, task.agent ?? "");
        }
      });
      const tasks = (signal.tasks ?? []).map((task) => {
        const own = results.get(task.id);
        return own ? applyResult(task, own) : task;
      });
      signals[signals.indexOf(signal)] = updateTasks(signal, tasks);

      const first =
        signal.items[signal.tasks?.indexOf(finished[0] as Task) ?? 0];
      const entry: InboxEntry = {
        id: makeId("inb"),
        summary: result.summary ?? "Your answer is needed to continue.",
        phase: first?.phase ?? "default",
        ...(first?.target?.id ? { targetId: first.target.id } : {}),
        initiativeId: await this.#repo.getActiveInitiativeId(),
        ...(result.kind === "failed" ||
        result.kind === "skipped" ||
        result.kind === "waiting"
          ? { kind: result.kind }
          : {}),
        signalId: signal.id,
        taskIds: finished.map((t) => t.id),
        read: false,
        createdAt: result.at,
      };
      const inbox = await this.#repo.listInbox();
      await this.#repo.saveInbox([entry, ...inbox].slice(0, 50));
    });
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

  async #saveToSource(
    source: TaskSource | undefined,
    result: TaskResult,
    /** Who worked on it, if this is their result. */
    handledBy?: string,
  ): Promise<void> {
    if (!source) return;
    if (source.kind === "comment") {
      const comment = await this.#repo.getComment(source.id);
      if (comment) {
        await this.#repo.saveComment({
          ...applyToComment(comment, result),
          ...(handledBy === undefined ? {} : { handledBy }),
        });
      }
      return;
    }
    const handler = await this.#handler(source);
    await handler?.saveResult(source.id, result, {
      records: await this.#records(),
      upsertRecord: this.#host.upsertRecord,
    });
  }
}

function newSignal(
  input: {
    readonly mode: SignalMode;
    readonly signalTarget?: SignalTarget;
    readonly items: readonly SignalItem[];
  },
  initiativeId: string,
): Signal {
  const id = makeId("sig");
  return updateTasks(
    {
      id,
      mode: input.mode,
      signalTarget: input.signalTarget ?? "workspace",
      initiativeId,
      items: input.items,
      status: "pending",
      createdAt: nowIso(),
    },
    createTasks(id, input.items),
  );
}

/** Whether somebody already does, or is going to do, what this signal asks for. */
function isRequested(signals: readonly Signal[], signal: Signal): boolean {
  const source = signal.tasks?.[0]?.source;
  return signals.some(
    (s) =>
      s.initiativeId === signal.initiativeId &&
      s.tasks?.some(
        (t) =>
          !isTaskFinal(t) &&
          t.source?.kind === source?.kind &&
          t.source?.id === source?.id,
      ),
  );
}

function chooseAgent(item: SignalItem, agent: string | undefined): SignalItem {
  if (agent === undefined) return item;
  const { agent: _before, ...rest } = item;
  return agent ? { ...rest, agent } : rest;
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

/** `answer` is the first one. Most tasks wait for a single record. */
const delivered = (
  records: readonly CollectionRecord[],
): Pick<TaskDelivery, "answer" | "answers"> => ({
  ...(records[0] ? { answer: records[0] } : {}),
  ...(records.length > 1 ? { answers: records } : {}),
});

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
