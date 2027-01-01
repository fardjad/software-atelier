import type { Task } from "../signals/index.ts";
import type {
  CollectionRecordsMap,
  CollectionSpec,
  InitiativeDriftReport,
  Iteration,
  Page,
  PageGroup,
  Unready,
  WorkspacePlaybook,
} from "../workspace/index.ts";
import type { DecisionContext } from "./record-save.ts";

/** What a Playbook can look at and change before pages are archived. */
export interface ArchiveContext extends DecisionContext {
  /** The pages that stay in their phases. */
  readonly remainingPages: readonly Page[];
  readonly pagesToArchive: readonly Page[];
  /** Pages of an archived group that stay. The iteration gets a copy of them. */
  readonly copies: readonly Page[];
  /** The groups that are archived. */
  readonly groups: readonly PageGroup[];
  /** What is archived with a reason. Core already checked that each one has one. */
  readonly unready: readonly Unready[];
  /** Where the user decided that, as whoever archives it says. The Playbook checks it. */
  readonly basis?: unknown;
  /** The iterations before this one. */
  readonly iterations: readonly Iteration[];
  readonly records: CollectionRecordsMap;
  readonly drift: InitiativeDriftReport;
  /** The tasks of the initiative that are not over. */
  readonly openTasks: readonly Task[];
  readonly collections: readonly CollectionSpec[];
  readonly playbook: WorkspacePlaybook;
  readonly upsertRecord: (
    collection: string,
    id: string,
    data: Readonly<Record<string, unknown>>,
  ) => Promise<void>;
  readonly deleteRecord: (collection: string, id: string) => Promise<void>;
}

/** What the iteration keeps besides its pages. */
export interface ArchiveResult {
  readonly collections?: Readonly<Record<string, readonly string[]>>;
  readonly artifacts?: Readonly<Record<string, unknown>>;
  /** The checked `basis`, which Core saves with each reason. */
  readonly basis?: unknown;
}
