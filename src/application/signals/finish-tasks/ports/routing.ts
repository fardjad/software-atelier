import type { Sending, Signal, Task } from "../../../../model/index.ts";

/** Which agents there are for the tasks of these signals. */
export interface FinishRouting {
  /** The id of the agent that somebody names, for the people behind the work. */
  findAgent(name: string, sending: Sending): Promise<string>;
  of(signals: readonly Signal[]): Promise<{
    assign(
      signal: Signal,
      task: Task,
    ): Promise<{
      readonly active: boolean;
      readonly external?: string;
      readonly away?: string;
    }>;
    /** Whether the agent that asked may not get what somebody else replied. */
    refusesAnswer(signal: Signal, task: Task): boolean;
    /** Why a task can never start, or null if it can. */
    unreachable(signal: Signal, task: Task): Promise<string | null>;
  }>;
}
