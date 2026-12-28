import type {
  ActiveAgents,
  ArchivedIteration,
  CollectionRecord,
  CollectionRecordsMap,
  CollectionSpec,
  Comment,
  DependencyBaseline,
  DocumentTemplate,
  EvaluatedImpactReport,
  ExternalAgent,
  ExternalAgentState,
  ImpactReportDocument,
  InboxEntry,
  InitiativeDriftReport,
  InitiativeSummary,
  IterationState,
  PageDocument,
  PersonalSettings,
  Playbook,
  PlaybookBundle,
  RoleCatalog,
  RoleSettings,
  Signal,
  WorkspaceConfig,
  WorkspaceValidationReport,
} from "../../model/index.ts";
import type { KnownTools } from "../agent-tools.ts";

export interface WorkspaceSnapshot {
  readonly config: WorkspaceConfig;
  /** The initiative this snapshot shows. */
  readonly activeInitiativeId: string;
  /** The initiative that is open for everyone who does not name one. */
  readonly openInitiativeId: string;
  readonly initiatives: readonly InitiativeSummary[];
  readonly playbooks: readonly Playbook[];
  readonly playbook: Playbook;
  readonly templates: readonly DocumentTemplate[];
  readonly pages: readonly PageDocument[];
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
  readonly iterationStates: Readonly<Record<string, IterationState>>;
  readonly iterations: readonly ArchivedIteration[];
  readonly impactReport: EvaluatedImpactReport;
  readonly validation: WorkspaceValidationReport;
  /** The built-in agents of this initiative, and which of them run now. */
  readonly agents?: {
    readonly catalog: RoleCatalog;
    readonly running: readonly string[];
    /** The agents that the user runs. */
    readonly external: readonly ExternalAgentState[];
  };
  /** Why tasks cannot start yet, by task id. */
  readonly taskHoldups?: Readonly<Record<string, string>>;
}

export interface WorkspaceRepository {
  /**
   * Runs a read-modify-write sequence while holding the workspace write lock, which excludes
   * other processes as well as other callers in this one. Nested calls join the outer lock.
   */
  runExclusive<T>(fn: () => Promise<T>): Promise<T>;

  /** Injects registered PlaybookBundles (Embedded + Extensions) so the repository stays Playbook-agnostic. */
  setPlaybookBundles?(bundles: readonly PlaybookBundle[]): void;

  /** Throws a `WorkspaceVersionError` if the stored data is older or newer than this program. */
  checkVersions(): Promise<void>;

  ensureInitialized(
    title?: string,
    goal?: string,
    playbookId?: string,
  ): Promise<WorkspaceConfig>;
  getSnapshot(): Promise<WorkspaceSnapshot>;

  listInitiatives(): Promise<readonly InitiativeSummary[]>;
  /** The named initiative inside `runInInitiative`, otherwise the open one. */
  getActiveInitiativeId(): Promise<string>;
  getOpenInitiativeId(): Promise<string>;
  /** Opens an initiative for everyone who does not name one. */
  setActiveInitiativeId(id: string): Promise<void>;
  /** Makes every read and save inside `fn` use this initiative, without opening it. */
  runInInitiative<T>(id: string, fn: () => Promise<T>): Promise<T>;
  createInitiative(input: {
    readonly title: string;
    readonly goal: string;
    readonly playbookId: string;
  }): Promise<WorkspaceConfig>;
  deleteInitiative(id: string): Promise<void>;

  listExtensionPlaybooks(): Promise<readonly Playbook[]>;
  listExtensionTemplatesByPlaybook(): Promise<
    Readonly<Record<string, readonly DocumentTemplate[]>>
  >;

  getConfig(): Promise<WorkspaceConfig>;
  saveConfig(config: WorkspaceConfig): Promise<void>;

  listPages(): Promise<readonly PageDocument[]>;
  savePage(page: PageDocument): Promise<void>;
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

  listSignals(): Promise<readonly Signal[]>;
  saveSignals(signals: readonly Signal[]): Promise<void>;
  /** The built-in agents that run, by initiative. An entry can be expired. */
  getActiveAgents(): Promise<Readonly<Record<string, ActiveAgents>>>;
  /** The agents that the user runs, for all initiatives. */
  getExternalAgents(): Promise<readonly ExternalAgent[]>;
  saveExternalAgents(agents: readonly ExternalAgent[]): Promise<void>;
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
  /** The skills and MCP servers that agents found on this machine. */
  getKnownTools(): Promise<KnownTools>;
  saveKnownTools(known: KnownTools): Promise<void>;
  saveActiveAgents(
    active: Readonly<Record<string, ActiveAgents>>,
  ): Promise<void>;

  getDependencyBaseline(): Promise<DependencyBaseline>;
  saveDependencyBaseline(baseline: DependencyBaseline): Promise<void>;

  getImpactReport(): Promise<ImpactReportDocument | null>;
  saveImpactReport(doc: ImpactReportDocument): Promise<void>;

  listIterations(): Promise<readonly ArchivedIteration[]>;
  saveIteration(iteration: ArchivedIteration): Promise<void>;
}

export type { CollectionSpec };
