import type { Iteration, PhaseId } from "./initiative.ts";
import type { IterationSearchEntry } from "./search.ts";
import type { ArchivedGroup } from "./unarchive-choice.ts";

export interface ArchivePolicy {
  readonly stageConnectors?: Readonly<Record<PhaseId, string>>;
  readonly snapshotCollections?: readonly string[];
  /** The pages of an iteration that only come back together. Without it, each comes back alone. */
  readonly groups?: (iteration: Iteration) => readonly ArchivedGroup[];
  /** Which text from the saved artifacts appears in search, besides the archived pages. */
  readonly searchEntries?: (
    iteration: Iteration,
  ) => readonly IterationSearchEntry[] | undefined;
}
