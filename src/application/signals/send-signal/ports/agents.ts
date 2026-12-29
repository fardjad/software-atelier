import type { Signal, Task } from "../../../../model/index.ts";

/** What sending needs to know about the agents that have the tasks. */
export interface SendAgents {
  of(signals: readonly Signal[]): Promise<{
    /** The agent that asked the awaited record of an answered task. */
    askerOf(signal: Signal, task: Task): string | undefined;
  }>;
  /** The project files that changed under a claim which did not end with a result. */
  leftFiles(claimId: string): Promise<readonly string[]>;
}
