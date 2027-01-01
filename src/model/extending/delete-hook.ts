import type { Task } from "../signals/index.ts";
import type {
  CollectionRecordsMap,
  Iteration,
  Page,
  RecordRef,
} from "../workspace/index.ts";
import type { DecisionContext } from "./record-save.ts";

/** What a Playbook can look at to say what is deleted with pages. */
export interface DeletePagesContext extends DecisionContext {
  /** The pages that are deleted. */
  readonly pages: readonly Page[];
  readonly remainingPages: readonly Page[];
  readonly iterations: readonly Iteration[];
  readonly records: CollectionRecordsMap;
  /** The tasks of the initiative that are not over. */
  readonly openTasks: readonly Task[];
  /** Where the user decided that, as whoever deletes them says. The Playbook checks it. */
  readonly basis?: unknown;
  /** Whether somebody only asks what would happen. A missing `basis` is no error then. */
  readonly isPreview: boolean;
}

/** What happens to something that belongs to a deleted page, for somebody to read first. */
export interface DeleteEffect {
  /** What it is, in a word that the user knows. */
  readonly kind: string;
  readonly title: string;
  /**
   * `removed` means that it stays, but does not apply any more. `restored` means that it applies
   * again.
   */
  readonly outcome: "deleted" | "removed" | "kept" | "restored";
  /** Why it is not simply deleted. */
  readonly because?: string;
}

/** What goes with the pages. Core saves it in one change, without `checkRecordSave`. */
export interface DeletePagesResult {
  readonly effects: readonly DeleteEffect[];
  readonly deleteRecords?: readonly RecordRef[];
  readonly saveRecords?: readonly (RecordRef & {
    readonly data: Readonly<Record<string, unknown>>;
  })[];
  /** The whole new `artifacts` of iterations that change, by the id of each. */
  readonly iterations?: Readonly<
    Record<
      string,
      {
        readonly artifacts: NonNullable<Iteration["artifacts"]>;
        /** Whether the iteration stays without any page, because something still points to it. */
        readonly isNeeded: boolean;
      }
    >
  >;
  /** Whether this takes back what somebody decided, which needs the permission `decide`. */
  readonly takesDecisionBack?: boolean;
  /** Whether an agent has to say with `basis` where the user decided it. */
  readonly needsBasis?: boolean;
}
