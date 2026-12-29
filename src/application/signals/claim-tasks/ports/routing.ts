import type { Signal, Task, TaskNeeds } from "../../../../model/index.ts";
import type { Claimant, ExternalClaimant } from "../../claimant.ts";

export interface ClaimAssignment {
  /** The role that handles the task in Atelier itself, or null if none can. */
  readonly agent: string | null;
  readonly role: string | null;
  readonly needs: TaskNeeds | null;
  readonly editsProjectFiles: boolean;
  readonly freshContext: boolean;
}

/** Which tasks a claimant may take. */
export interface ClaimRouting {
  /** The claimant as it is saved, because the user can change it. */
  asSaved(by: Claimant | undefined): Promise<Claimant | undefined>;
  of(
    signals: readonly Signal[],
    now?: number,
  ): Promise<{
    mayTake(
      signal: Signal,
      task: Task,
      by: Claimant | undefined,
    ): Promise<boolean>;
    /** Why a task can never start, or null if it can. */
    unreachable(signal: Signal, task: Task): Promise<string | null>;
    assign(signal: Signal, task: Task): Promise<ClaimAssignment>;
    editsAsExternal(
      signal: Signal,
      assignment: ClaimAssignment,
      by: ExternalClaimant,
    ): Promise<boolean>;
  }>;
}
