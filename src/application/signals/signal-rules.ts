/** What holds for signals and claims in every use case. Changes nothing that is saved. */
import {
  awaitedRecords,
  createTasks,
  isTaskClaimable,
  isTaskFinal,
  MESSAGE_ACTION,
  type NewTask,
  type RecordRef,
  type Sending,
  type Signal,
  type SignalTarget,
  type Task,
  withTasks,
} from "../../model/index.ts";

export const sameRecord = (a: RecordRef | undefined, b: RecordRef): boolean =>
  a?.collection === b.collection && a.id === b.id;

export const isAwaitedBy = (task: Task, ref: RecordRef): boolean =>
  awaitedRecords(task).some((r) => sameRecord(r, ref));

export const MAX_LISTED_FILES = 30;
export const INSTANCE_GONE = "The instance that had this message is gone.";

export function nowIso(): string {
  return new Date().toISOString();
}

export function makeId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
}

/** Only the instance that got a message knows what it is about, so nobody else can have it. */
export const isLostMessage = (task: Task) =>
  task.action === MESSAGE_ACTION &&
  !task.answerPending &&
  isTaskClaimable(task, Date.now());

/** Tasks that had the project files when their agent disappeared. */
export const expiredEdits = (signals: readonly Signal[], now: number) =>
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

/** Names tasks in the list of who changed what. */
export function workIn(tasks: readonly Pick<Task, "target">[]): string {
  if (tasks.length > 1) return `${tasks.length} tasks`;
  const target = tasks[0]?.target;
  return target ? `the task about "${target.label ?? target.id}"` : "a task";
}

export const signalGone = (what: string): string =>
  `${what} is not there. Its initiative was deleted, or it is on another branch. Nothing was saved. Stop here.`;

export function findSignal(signals: readonly Signal[], id: string): Signal {
  const signal = signals.find((s) => s.id === id);
  if (!signal) throw new Error(signalGone(`Signal "${id}"`));
  return signal;
}

/** The signal, which has to be from this initiative. */
export function findSignalOf(
  signals: readonly Signal[],
  id: string,
  initiativeId: string,
): Signal {
  const signal = findSignal(signals, id);
  if (signal.initiativeId !== initiativeId) {
    throw new Error(
      // Whoever asks may not be able to see the other one, so this does not name it.
      `Signal "${id}" does not belong to this initiative. Name its own one with \`--initiative\`. Nothing was changed.`,
    );
  }
  return signal;
}

export function holdsClaim(signal: Signal, claimId: string): boolean {
  return signal.tasks.some(
    (t) => t.status === "running" && t.claimId === claimId,
  );
}

/** Renews everything a claim holds, and never shortens it. */
export function extendClaim(
  signals: Signal[],
  claimId: string,
  claimForMs: number,
): void {
  const until = new Date(Date.now() + claimForMs).toISOString();
  for (const [i, signal] of signals.entries()) {
    if (!holdsClaim(signal, claimId)) continue;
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

export function newSignal(
  input: {
    readonly signalTarget?: SignalTarget;
    readonly tasks: readonly NewTask[];
  },
  initiativeId: string,
  sending?: Sending,
): Signal {
  const id = makeId("sig");
  return withTasks({
    id,
    signalTarget: input.signalTarget ?? "workspace",
    initiativeId,
    createdAt: nowIso(),
    tasks: createTasks(id, input.tasks, sending),
  });
}

/** Whether somebody already does, or is going to do, what this signal asks for. */
export function isRequested(
  signals: readonly Signal[],
  signal: Signal,
): boolean {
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

export function chooseAgent<T extends NewTask>(
  task: T,
  agent: string | undefined,
): T {
  if (agent === undefined) return task;
  const { chosenAgent: _before, ...rest } = task;
  return (agent ? { ...rest, chosenAgent: agent } : rest) as T;
}

export function lostClaim(signal: Signal, claimId: string): Error {
  return new Error(
    `Claim "${claimId}" on signal "${signal.id}" is no longer valid (signal is ${signal.status}). Another agent may have it. Nothing was changed.`,
  );
}

export const claimRanOut = (claimId: string): Error =>
  new Error(
    `Claim "${claimId}" ran out, so another agent can take the work. Nothing was changed. Renew the claim first. That works if nobody has taken the work yet.`,
  );

/** Offers a task again. `left` are the files that its agent changed. */
export function withoutClaim(task: Task, left: readonly string[]): Task {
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

export function closeTask(task: Task, reason: string): Task {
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
