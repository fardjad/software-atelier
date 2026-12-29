import type { Signal, TaskDelivery } from "../../../../model/index.ts";

/** What earlier agents left in the project. */
export interface ClaimProjectFiles {
  /** The project files that changed under a claim which did not end with a result. */
  leftFiles(claimId: string): Promise<readonly string[]>;
  /** What the agent of this work has to hear about what others left behind. */
  takeLeftFiles(work: {
    readonly signal: Signal;
    readonly claimId: string;
    readonly tasks: readonly TaskDelivery[];
    readonly expired?: readonly {
      readonly claimId: string;
      readonly initiativeId: string;
    }[];
  }): Promise<string | undefined>;
}
