import type {
  Signal,
  Task,
  TaskOrigin,
  TaskResult,
} from "../../../../model/index.ts";

/** What sending needs from the lifecycle of tasks. */
export interface SendLifecycle {
  /** Applies what the user changed to the origins of unfinished tasks. Does not save. */
  refresh(signals: readonly Signal[]): Promise<Signal[]>;
  /** Saves a result in the origins of the tasks, then in the tasks, and reports it. */
  settle(
    signals: Signal[],
    signal: Signal,
    finished: readonly Task[],
    result: TaskResult,
  ): Promise<void>;
  /** What has to happen once tasks have ended. */
  afterChanges(signals: Signal[]): Promise<void>;
  /** Saves in origins without this looking like a change by the user. */
  save(fn: () => Promise<void>): Promise<void>;
  saveToOrigin(
    origin: TaskOrigin | undefined,
    result: TaskResult,
  ): Promise<void>;
  /** Tells the origin of a task that somebody chose another agent, or Auto. */
  saveChoice(
    origin: TaskOrigin | undefined,
    agent: string | undefined,
  ): Promise<void>;
  /** Why nobody needs a result for this origin any more, or null if somebody does. */
  withdrawnReason(origin: TaskOrigin | undefined): Promise<string | null>;
}
