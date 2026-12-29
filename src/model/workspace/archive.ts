import type { PageGroup } from "./alignment.ts";
import type { CollectionRecordsMap, CollectionSpec } from "./collections.ts";
import type { Iteration, Page, PhaseId } from "./initiative.ts";
import type { WorkspacePlaybook } from "./playbook.ts";
import type { IterationSearchEntry } from "./search.ts";

export interface IterationCloseContext {
  /** The pages that stay in their phases. */
  readonly remainingPages: readonly Page[];
  readonly pagesToArchive: readonly Page[];
  /** Pages of an archived group that stay. The iteration gets a copy of them. */
  readonly copies: readonly Page[];
  /** The groups that are archived. */
  readonly groups: readonly PageGroup[];
  /** The iterations before this one. */
  readonly iterations: readonly Iteration[];
  readonly records: CollectionRecordsMap;
  readonly collections: readonly CollectionSpec[];
  readonly playbook: WorkspacePlaybook;
  readonly upsertRecord: (
    collection: string,
    id: string,
    data: Readonly<Record<string, unknown>>,
  ) => Promise<void>;
  readonly deleteRecord: (collection: string, id: string) => Promise<void>;
}

export interface IterationCloseResult {
  readonly collections?: Readonly<Record<string, readonly string[]>>;
  readonly artifacts?: Readonly<Record<string, unknown>>;
}

export interface ArchivePolicy {
  readonly stageConnectors?: Readonly<Record<PhaseId, string>>;
  readonly snapshotCollections?: readonly string[];
  readonly onCloseIteration?: (
    ctx: IterationCloseContext,
  ) => Promise<IterationCloseResult> | IterationCloseResult;
  /** Which text from the saved artifacts appears in search, besides the archived pages. */
  readonly searchEntries?: (
    iteration: Iteration,
  ) => readonly IterationSearchEntry[] | undefined;
}
