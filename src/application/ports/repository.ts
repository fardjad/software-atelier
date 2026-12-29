import type {
  ActiveAgents,
  CollectionRecord,
  CollectionRecordsMap,
  CollectionSpec,
  Comment,
  DependencyBaseline,
  EvaluatedImpact,
  ExternalAgent,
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
  PersonalSettings,
  Playbook,
  PlaybookBundle,
  RoleCatalog,
  RoleSettings,
  Signal,
  ValidationReport,
} from "../../model/index.ts";
import type { KnownTools } from "../agents/index.ts";

/** An initiative that is in the workspace, but cannot be used until somebody changes its files. */
export interface RefusedInitiative {
  readonly id: string;
  readonly reason: string;
}

/** An initiative, with the name that its data on this machine has. */
export interface InitiativeRef {
  readonly id: string;
  readonly localName: string;
}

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

/** What all initiatives share, and which ones there are. */
export interface WorkspaceRepository {
  /**
   * Runs a read-modify-write sequence while holding the workspace write lock, which excludes
   * other processes as well as other callers in this one. Nested calls join the outer lock.
   *
   * The outermost call is one change. A repository can collect its files, and only save them once
   * `fn` returns. Then `fn` reads what it saved, everybody else reads the old files, and nothing is
   * saved if `fn` throws.
   */
  runExclusive<T>(fn: () => Promise<T>): Promise<T>;
  /**
   * Runs `fn` once the files of the current change are saved, and never if it fails. If they are
   * not collected, `fn` runs now, and this returns what it returns.
   */
  afterChange(fn: () => unknown): unknown;
  /**
   * Runs `fn`, which only reads, so that it sees each change completely or not at all. Use it if
   * several files have to fit together. `fn` can run more than once.
   */
  readTogether<T>(fn: () => Promise<T>): Promise<T>;
  /** Whether no new work may be claimed, because the processes of the workspace restart. */
  areClaimsPaused(): Promise<boolean>;

  /** Injects registered PlaybookBundles (Embedded + Extensions) so the repository stays Playbook-agnostic. */
  setPlaybookBundles?(bundles: readonly PlaybookBundle[]): void;

  /** Throws a `WorkspaceVersionError` if the stored data is older or newer than this program. */
  checkVersions(): Promise<void>;
  /** The same for the data of one initiative on this machine. Also fails if it was deleted. */
  checkLocalData(localName: string): Promise<void>;

  listInitiatives(): Promise<readonly InitiativeSummary[]>;
  listRefusedInitiatives(): Promise<readonly RefusedInitiative[]>;
  /** Null if it is not here. Fails if it cannot be used. */
  findInitiative(idOrName: string): Promise<InitiativeRef | null>;
  /** Null if there is none. */
  getOpenInitiativeId(): Promise<string | null>;
  /** Opens an initiative for everyone who does not name one. */
  openInitiative(id: string): Promise<void>;
  /** Makes every read and save inside `fn` use this initiative, without opening it. */
  runInInitiative<T>(idOrName: string, fn: () => Promise<T>): Promise<T>;
  createInitiative(input: {
    readonly title: string;
    readonly goal: string;
    readonly playbookId?: string;
    readonly id?: string;
  }): Promise<Initiative>;
  /** Also deletes everything about it on this machine. */
  deleteInitiative(idOrName: string): Promise<void>;

  listPlaybooks(): Promise<readonly Playbook[]>;
  listExtensionPlaybooks(): Promise<readonly Playbook[]>;
  listExtensionTemplatesByPlaybook(): Promise<
    Readonly<Record<string, readonly PageTemplate[]>>
  >;

  listSignals(): Promise<readonly Signal[]>;
  saveSignals(signals: readonly Signal[]): Promise<void>;
  /** The built-in agents that run, by initiative. An entry can be expired. */
  getActiveAgents(): Promise<Readonly<Record<string, ActiveAgents>>>;
  /** The agents that the user runs, for all initiatives. */
  getExternalAgents(): Promise<readonly ExternalAgent[]>;
  saveExternalAgents(agents: readonly ExternalAgent[]): Promise<void>;
  /** The skills and MCP servers that agents found on this machine. */
  getKnownTools(): Promise<KnownTools>;
  saveKnownTools(known: KnownTools): Promise<void>;
  /** Those of an initiative, which can be on another branch now. */
  getActiveAgentsOf(localName: string): Promise<ActiveAgents | null>;
  /** Null means that they stopped. */
  saveActiveAgents(
    localName: string,
    active: ActiveAgents | null,
  ): Promise<void>;

  /** The names of what controllers saved for an initiative in the password store. */
  listSavedKeys(localName: string): Promise<readonly string[]>;
  saveSavedKeys(localName: string, names: readonly string[]): Promise<void>;
  /** The same for deleted initiatives, by local name. */
  listKeysOfDeleted(): Promise<Readonly<Record<string, readonly string[]>>>;
  forgetKeysOfDeleted(
    localName: string,
    names: readonly string[],
  ): Promise<void>;
}

/** The content of one initiative: the named one inside `runInInitiative`, otherwise the open one. */
export interface InitiativeRepository {
  /** Fails if there is no initiative. */
  currentInitiativeId(): Promise<string>;
  getSnapshot(): Promise<InitiativeSnapshot>;
  getInitiative(): Promise<Initiative>;
  saveInitiative(initiative: Initiative): Promise<void>;

  listPages(): Promise<readonly Page[]>;
  savePage(page: Page): Promise<void>;
  deletePage(slug: string): Promise<void>;

  /** Generic per-record persistence for any Playbook-declared CollectionSpec. */
  listCollectionNames(): Promise<readonly string[]>;
  listRecords(collection: string): Promise<readonly CollectionRecord[]>;
  getRecord(collection: string, id: string): Promise<CollectionRecord | null>;
  saveRecord(collection: string, record: CollectionRecord): Promise<void>;
  deleteRecord(collection: string, id: string): Promise<void>;

  listComments(): Promise<readonly Comment[]>;
  getComment(id: string): Promise<Comment | null>;
  saveComment(comment: Comment): Promise<void>;
  deleteComment(id: string): Promise<void>;

  listInbox(): Promise<readonly InboxEntry[]>;
  saveInbox(entries: readonly InboxEntry[]): Promise<void>;

  /** What the current initiative saved for each agent, without values that are not set. */
  getSharedRoleSettings(): Promise<
    Readonly<Record<string, Partial<RoleSettings>>>
  >;
  saveSharedRoleSettings(
    roleId: string,
    settings: Partial<RoleSettings>,
  ): Promise<void>;
  /** The choices of this person for the current initiative. They stay on this machine. */
  getPersonalRoleSettings(): Promise<
    Readonly<Record<string, PersonalSettings>>
  >;
  savePersonalRoleSettings(
    roleId: string,
    settings: PersonalSettings,
  ): Promise<void>;

  getDependencyBaseline(): Promise<DependencyBaseline>;
  saveDependencyBaseline(baseline: DependencyBaseline): Promise<void>;

  listIterations(): Promise<readonly Iteration[]>;
  saveIteration(iteration: Iteration): Promise<void>;
}

export type Repository = WorkspaceRepository & InitiativeRepository;

export type { CollectionSpec };
