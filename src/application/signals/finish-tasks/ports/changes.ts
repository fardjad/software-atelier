import type { ChangeList } from "../../../../model/index.ts";

/** What changed while an agent worked. */
export interface FinishChanges {
  detect(
    claimId: string,
    initiativeId: string,
    collection?: string,
  ): Promise<{
    readonly changes: Omit<ChangeList, "fileCount">;
    /** Keeps the changes for these tasks on this machine. */
    keep(taskIds: readonly string[]): Promise<void>;
  } | null>;
}
