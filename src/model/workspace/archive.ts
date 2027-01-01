import type { Iteration, PhaseId } from "./initiative.ts";
import type { IterationSearchEntry } from "./search.ts";

export interface ArchivePolicy {
  readonly stageConnectors?: Readonly<Record<PhaseId, string>>;
  readonly snapshotCollections?: readonly string[];
  /** Which text from the saved artifacts appears in search, besides the archived pages. */
  readonly searchEntries?: (
    iteration: Iteration,
  ) => readonly IterationSearchEntry[] | undefined;
}
