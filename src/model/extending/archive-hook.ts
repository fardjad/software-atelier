import type { Task } from "../signals/index.ts";
import type {
  ArchiveReason,
  CollectionRecordsMap,
  CollectionSpec,
  InitiativeDriftReport,
  Iteration,
  Page,
  PageGroup,
  ReturningGroup,
  ReturningPage,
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
  /** The whole new `artifacts` of earlier iterations that this changes, by the id of each. */
  readonly iterations?: Readonly<
    Record<string, Readonly<Record<string, unknown>>>
  >;
  /** The checked `basis`, which Core saves with each reason. */
  readonly basis?: unknown;
}

/** What a Playbook can look at and change before pages come back from iterations. */
export interface UnarchiveContext extends DecisionContext {
  /** All pages, as they are with the ones that come back. */
  readonly pages: readonly Page[];
  readonly returning: readonly ReturningPage[];
  /** What comes back together, and each page that is in no group. */
  readonly groups: readonly ReturningGroup[];
  /** All iterations as they were before. */
  readonly iterations: readonly Iteration[];
  /** The iterations that something leaves, without it. Core does not change their `artifacts`. */
  readonly remaining: readonly Iteration[];
  /** The reasons that are taken back. */
  readonly reasons: readonly ArchiveReason[];
  /** Where the user decided that, as whoever does it says. The Playbook checks it. */
  readonly basis?: unknown;
  readonly records: CollectionRecordsMap;
  /** Saves a record as the iteration had it, without `checkRecordSave`. */
  readonly restoreRecord: (
    collection: string,
    id: string,
    data: Readonly<Record<string, unknown>>,
  ) => Promise<void>;
}

/** What iterations keep after something came back from them, by the id of each. */
export type UnarchiveResult = Readonly<
  Record<
    string,
    {
      readonly collections?: NonNullable<Iteration["collections"]>;
      readonly artifacts?: NonNullable<Iteration["artifacts"]>;
      /** Whether the iteration stays without any page, because something still points to it. */
      readonly isNeeded?: boolean;
    }
  >
>;
