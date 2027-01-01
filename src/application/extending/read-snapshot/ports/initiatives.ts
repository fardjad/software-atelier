import type { InitiativeSummary } from "../../../../model/index.ts";

export interface SnapshotInitiatives {
  /** Those that are there for whoever asks. */
  reachable(
    initiatives: readonly InitiativeSummary[],
  ): readonly InitiativeSummary[];
  /** The one that is open for whoever asks. Null if there is none. */
  getOpenInitiativeId(): Promise<string | null>;
  /** Whether all of them are. */
  reachesAll(): boolean;
}
