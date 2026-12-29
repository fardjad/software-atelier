import type { Signal, Task } from "../../../../model/index.ts";

/** What claiming needs from the lifecycle of tasks. */
export interface ClaimLifecycle {
  /** Applies what the user changed to the origins of unfinished tasks. Does not save. */
  refresh(signals: readonly Signal[]): Promise<Signal[]>;
  /** The same, and saves. */
  refreshStored(): Promise<void>;
  /** True once everything that the task waits for is settled or deleted. */
  canContinue(task: Task): Promise<boolean>;
}
