import type {
  CollectionRecordsMap,
  Comment,
  EvaluatedImpact,
  ExternalAgentState,
  InboxEntry,
  Initiative,
  InitiativeDriftReport,
  InitiativeSummary,
  Iteration,
  IterationSearchEntry,
  Page,
  PageGrouping,
  PageState,
  PageTemplate,
  Playbook,
  RoleCatalog,
  Signal,
  ValidationReport,
} from "../../../model/index.ts";
import type { RefusedInitiative } from "../../workspace/index.ts";

/** The snapshot data read by the store before the use case adds impact. */
export type StoredSnapshot = Omit<InitiativeSnapshot, "impact">;

export interface InitiativeSnapshot {
  /** The initiative that this shows. */
  readonly initiative: Initiative;
  /** The initiative that is open for everyone who does not name one. */
  readonly openInitiativeId: string;
  readonly initiatives: readonly InitiativeSummary[];
  readonly refusedInitiatives: readonly RefusedInitiative[];
  readonly playbooks: readonly Playbook[];
  readonly playbook: Playbook;
  readonly templates: readonly PageTemplate[];
  readonly pages: readonly Page[];
  /** Playbook-declared typed collections persisted through Core's storage-agnostic port. */
  readonly records: CollectionRecordsMap;
  readonly collections: readonly {
    readonly id: string;
    readonly label: string;
    readonly cardinality: "list" | "singleton";
    readonly phase?: string;
    readonly count: number;
  }[];
  readonly comments: readonly Comment[];
  readonly inbox: readonly InboxEntry[];
  readonly signals: readonly Signal[];
  readonly drift: InitiativeDriftReport;
  readonly pageStates: Readonly<Record<string, PageState>>;
  /** Null if the Playbook does not group pages. */
  readonly pageGrouping: PageGrouping | null;
  /** The slugs of the pages that can go into an iteration although they are not settled. */
  readonly addablePages: readonly string[];
  readonly iterations: readonly Iteration[];
  /** Search entries supplied by the Playbook, by iteration id. */
  readonly iterationSearchEntries?: Readonly<
    Record<string, readonly IterationSearchEntry[]>
  >;
  readonly impact: EvaluatedImpact;
  readonly validation: ValidationReport;
  /** The built-in agents of this initiative, and which of them run now. */
  readonly agents?: {
    readonly catalog: RoleCatalog;
    readonly running: readonly string[];
    /** The agents that the user runs. */
    readonly external: readonly ExternalAgentState[];
  };
  /** Why tasks cannot start yet, by task id. */
  readonly taskHoldups?: Readonly<Record<string, string>>;
  /** Roles with no available agent, by task id. */
  readonly taskMissingRoles?: Readonly<Record<string, string>>;
}
