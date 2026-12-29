import type { Signal, Task } from "../../../../model/index.ts";

/** Which agents there are for the tasks of these signals. */
export interface FinishRouting {
  of(signals: readonly Signal[]): Promise<{
    assign(
      signal: Signal,
      task: Task,
    ): Promise<{
      readonly active: boolean;
      readonly external?: string;
      readonly away?: string;
    }>;
    /** Why a task can never start, or null if it can. */
    unreachable(signal: Signal, task: Task): Promise<string | null>;
  }>;
}
