/** Puts the use cases together. */
import type {
  ChangeOrigin,
  EffectiveSettings,
  PlaybookBundle,
  UserMessage,
  UserReply,
} from "../model/index.ts";
import {
  freeKeptPlaces,
  HoldProjectFiles,
  leaveFiles,
  ManageExternalAgents,
  ManageInstances,
  ManageKeys,
  ManageRoles,
  RouteTasks,
} from "./agents/index.ts";
import {
  type DiagramSyntaxValidator,
  ListContributions,
  LoadPlaybooks,
  PlaybookRegistry,
  ReadSnapshot,
  RunOperation,
  Validate,
} from "./extending/index.ts";
import {
  AskUser,
  ClaimTasks,
  Comments,
  FinishTasks,
  ManageInbox,
  ReadSignals,
  SendSignal,
  Settlement,
} from "./signals/index.ts";
import {
  ApplyChangeSet,
  CheckVersions,
  CloseIteration,
  ContentChanges,
  ManageInitiatives,
  parseChangeSet,
  ReadContent,
  ReadImpact,
  Reconcile,
  SavePage,
  SaveRecord,
  Search,
} from "./workspace/index.ts";

/** What a use case needs from the adapter behind a port. */
type PortOf<UseCase, Name extends string> = UseCase extends new (
  ports: infer Ports,
  // biome-ignore lint/suspicious/noExplicitAny: The other parameters are no ports.
  ...rest: any[]
) => unknown
  ? Ports extends { readonly [key in Name]?: infer Port }
    ? NonNullable<Port>
    : never
  : never;

/** What the workspace is stored in: the store ports of all use cases. */
export type AtelierRepository = PortOf<typeof ApplyChangeSet, "store"> &
  PortOf<typeof AskUser, "store"> &
  PortOf<typeof CheckVersions, "store"> &
  PortOf<typeof ClaimTasks, "store"> &
  PortOf<typeof CloseIteration, "store"> &
  PortOf<typeof Comments, "store"> &
  PortOf<typeof ContentChanges, "store"> &
  PortOf<typeof FinishTasks, "store"> &
  PortOf<typeof HoldProjectFiles, "store"> &
  PortOf<typeof ListContributions, "store"> &
  PortOf<typeof LoadPlaybooks, "store"> &
  PortOf<typeof ManageExternalAgents, "store"> &
  PortOf<typeof ManageInbox, "store"> &
  PortOf<typeof ManageInitiatives, "store"> &
  PortOf<typeof ManageInstances, "store"> &
  ConstructorParameters<typeof ManageKeys>[0] &
  PortOf<typeof ManageRoles, "store"> &
  PortOf<typeof ReadContent, "store"> &
  PortOf<typeof ReadSignals, "store"> &
  PortOf<typeof ReadSnapshot, "store"> &
  PortOf<typeof Reconcile, "store"> &
  PortOf<typeof RouteTasks, "store"> &
  PortOf<typeof SavePage, "store"> &
  PortOf<typeof SaveRecord, "store"> &
  PortOf<typeof SendSignal, "store">;

/** Finds out what agents changed: the change ports of all use cases. */
export type AtelierChanges = PortOf<typeof FinishTasks, "changes"> &
  PortOf<typeof HoldProjectFiles, "changes"> &
  PortOf<typeof ReadSignals, "changes"> &
  NonNullable<PortOf<typeof ClaimTasks, "context">["changes"]>;

/** Tells the programs that something changed. */
export type AtelierEvents = PortOf<typeof ContentChanges, "events">;

interface ServiceOptions {
  readonly diagramValidator?: DiagramSyntaxValidator;
  readonly playbooks?: readonly PlaybookBundle[];
  readonly registry?: PlaybookRegistry;
  /** Where the changes made through this service come from. */
  readonly origin?: ChangeOrigin;
  /** Finds out what agents changed. Without it, only they say so. */
  readonly changes?: AtelierChanges;
}

export class AtelierService {
  readonly #repo: AtelierRepository;
  readonly #changes: ContentChanges;
  readonly #versions: CheckVersions;
  readonly #playbooks: LoadPlaybooks;
  readonly #contributions: ListContributions;
  readonly #snapshot: ReadSnapshot;
  readonly #content: ReadContent;
  readonly #impact: ReadImpact;
  readonly #initiatives: ManageInitiatives;
  readonly #pages: SavePage;
  readonly #records: SaveRecord;
  readonly #reconcile: Reconcile;
  readonly #iterations: CloseIteration;
  readonly #search: Search;
  readonly #operations: RunOperation;
  readonly #validate: Validate;
  readonly #roles: ManageRoles;
  readonly #routing: RouteTasks;
  readonly #files: HoldProjectFiles;
  readonly #instances: ManageInstances;
  readonly #external: ManageExternalAgents;
  readonly #keys: ManageKeys;
  readonly #finish: FinishTasks;
  readonly #send: SendSignal;
  readonly #claims: ClaimTasks;
  readonly #read: ReadSignals;
  readonly #comments: Comments;
  readonly #inbox: ManageInbox;
  readonly #ask: AskUser;

  constructor(
    repo: AtelierRepository,
    events: AtelierEvents,
    optionsOrValidator?: DiagramSyntaxValidator | ServiceOptions,
  ) {
    this.#repo = repo;
    const options: ServiceOptions =
      optionsOrValidator && "validateMermaidBlocks" in optionsOrValidator
        ? { diagramValidator: optionsOrValidator }
        : (optionsOrValidator ?? {});
    const playbooks = new LoadPlaybooks({
      store: repo,
      registry:
        options.registry ?? new PlaybookRegistry(options.playbooks ?? []),
    });
    const { registry } = playbooks;
    // Made before the signals use cases that do its work, because they need it in turn.
    const lifecycle = { refreshStored: () => settlement.refreshStored() };
    const changes = new ContentChanges({
      store: repo,
      playbooks,
      events,
      lifecycle,
      origin: options.origin ?? "cli",
    });
    this.#changes = changes;
    this.#playbooks = playbooks;

    const notify = (reason: string) => changes.notify(reason);
    const inInitiative = <T>(id: string, fn: () => Promise<T>) =>
      changes.inInitiative(id, fn);
    const change = <T>(fn: () => Promise<T>) => changes.change(fn);
    const changeSource = <T>(fn: () => Promise<T>) => changes.changeSource(fn);
    const assertWritable = () => changes.assertWritable();
    const author = () => changes.author();
    const currentPlaybook = () => playbooks.currentPlaybook();
    const actionOwners = () => this.#contributions.actionOwners();
    const getPage = (slug: string) => this.getPage(slug);
    const content = { snapshot: () => this.getSnapshot() };

    this.#versions = new CheckVersions({ store: repo });
    this.#contributions = new ListContributions({
      store: repo,
      registry,
      playbooks,
    });
    this.#content = new ReadContent({ content, store: repo, playbooks });
    this.#impact = new ReadImpact({ content });
    this.#search = new Search({ content, playbooks });
    this.#validate = new Validate({
      content,
      playbooks: {
        activeCollections: (id) => playbooks.activeCollections(id),
        validators: (id) => registry.validators(id),
        roles: (id) => registry.roles(id),
      },
      diagrams: options.diagramValidator,
    });
    this.#initiatives = new ManageInitiatives({
      store: repo,
      host: { change, notify },
      playbooks,
      lifecycle,
    });
    this.#pages = new SavePage({
      store: repo,
      host: { change, notify },
      playbooks,
    });
    this.#records = new SaveRecord({
      store: repo,
      content,
      host: { changeSource, notify, author },
      playbooks,
      check: playbooks,
    });
    const applyChangeSet = new ApplyChangeSet({
      store: repo,
      content,
      host: { notify, author },
      playbooks,
      check: playbooks,
      lifecycle,
    });
    this.#reconcile = new Reconcile({
      store: repo,
      host: { change, notify },
      playbooks,
    });
    this.#iterations = new CloseIteration({
      store: repo,
      content,
      host: { changeSource, notify },
      playbooks,
      records: this.#records,
    });
    this.#roles = new ManageRoles({
      store: repo,
      host: {
        notify,
        change,
        rolesOf: (playbookId) => registry.roles(playbookId),
      },
    });
    const roles = () => this.#roles.listRoles();
    this.#routing = new RouteTasks({
      store: repo,
      host: { inInitiative, currentPlaybook, roles },
    });
    this.#files = new HoldProjectFiles({
      store: repo,
      host: { notify, inInitiative },
      routing: this.#routing,
      changes: options.changes,
    });
    this.#instances = new ManageInstances({
      store: repo,
      host: { notify },
      files: this.#files,
    });
    this.#external = new ManageExternalAgents({
      store: repo,
      host: {
        notify,
        roles,
        allRoles: () => registry.allRoles(),
        requireInitiative: (id) => this.#initiatives.requireInitiative(id),
      },
    });
    this.#keys = new ManageKeys(repo);
    this.#read = new ReadSignals({
      store: repo,
      playbook: { currentPlaybook },
      changes: options.changes,
    });
    const finishHost = {
      notify,
      inInitiative,
      currentPlaybook,
      assertWritable,
      upsertRecord: async (
        collection: string,
        id: string,
        data: Readonly<Record<string, unknown>>,
      ) => {
        await this.upsertRecord(collection, data, id);
      },
    };
    const settlement = new Settlement(repo, finishHost, this.#routing);
    this.#finish = new FinishTasks({
      store: repo,
      host: finishHost,
      routing: this.#routing,
      places: { freePlaces: freeKeptPlaces, leave: leaveFiles },
      settlement: settlement,
      changes: options.changes,
    });
    this.#send = new SendSignal({
      store: repo,
      host: {
        notify,
        change,
        inInitiative,
        currentPlaybook,
        assertWritable,
      },
      lifecycle: settlement,
      agents: {
        of: (signals) => this.#routing.of(signals),
        leftFiles: (claimId) => this.#files.leftFiles(claimId),
      },
      queue: this.#read,
    });
    this.#claims = new ClaimTasks({
      store: repo,
      host: {
        notify,
        inInitiative,
        currentPlaybook,
        assertWritable,
        actionOwners,
      },
      routing: this.#routing,
      files: this.#files,
      lifecycle: settlement,
      context: {
        overview: (kind) => this.#read.overview(kind),
        changes: options.changes,
      },
    });
    this.#comments = new Comments({
      store: repo,
      host: {
        notify,
        change,
        changeSource,
        getPage,
        send: (input) => this.emitSignal(input),
      },
    });
    this.#inbox = new ManageInbox({ store: repo, host: { notify } });
    this.#ask = new AskUser({
      store: repo,
      host: {
        getPage,
        upsertRecord: (collection, data, id) =>
          this.upsertRecord(collection, data, id),
        playbook: async () =>
          playbooks.activeBundle((await this.getSnapshot()).playbook.id),
        checkTasks: (claimId, taskIds) => this.checkTasks(claimId, taskIds),
        finishTasks: (input) => this.finishTasks(input),
      },
    });
    this.#snapshot = new ReadSnapshot({
      store: repo,
      agents: {
        holdups: () => this.#routing.holdups(),
        listExternalAgents: () => this.#external.listExternalAgents(),
      },
      contributions: this.#contributions,
      playbooks: {
        activeBundle: (id) => playbooks.activeBundle(id),
        roles: (id) => registry.roles(id),
      },
    });
    this.#operations = new RunOperation({
      host: { change },
      claims: this.#claims,
      operations: this.#contributions,
      content: {
        snapshot: content.snapshot,
        applyChangeSet: (edits) => applyChangeSet.apply(parseChangeSet(edits)),
        reconcileWith: (alignments) =>
          this.#reconcile.reconcileWith(alignments),
      },
      signals: {
        sendTask: (task) => this.#send.emitOnce(task),
        listTasks: () => this.#read.listTasks(),
        noteSaved: (origin, ids) => this.#finish.noteSaved(origin, ids),
        noteAligned: (origin, aligned) =>
          this.#finish.noteAligned(origin, aligned),
        noteChanged: (claimId, ids) => this.#finish.noteChanged(claimId, ids),
      },
    });
  }

  // --- Changes ---

  /**
   * Holds the workspace write lock across a read-modify-write sequence. Every mutating method
   * already takes it, so use this only to combine a read with the write that depends on it.
   */
  readonly runExclusive: AtelierRepository["runExclusive"] = (fn) =>
    this.#repo.runExclusive(fn);
  /**
   * Runs `fn`, which only reads, so that it sees each change completely or not at all. Use it if
   * several reads have to fit together. `fn` can run more than once.
   */
  readonly readTogether: AtelierRepository["readTogether"] = (fn) =>
    this.#repo.readTogether(fn);
  /** Makes everything inside `fn` read and change this initiative, whichever one is open. */
  readonly inInitiative: ContentChanges["inInitiative"] = (...input) =>
    this.#changes.inInitiative(...input);
  /**
   * Runs `fn` as a built-in agent, which must not approve or answer anything for the user.
   * `messages` is what the user typed to it, and not what the agent says about that.
   */
  asAgent<T>(
    fn: () => Promise<T>,
    messages: readonly UserMessage[] = [],
  ): Promise<T> {
    return this.#changes.asAgent(fn, messages);
  }

  // --- Playbooks and extensions ---

  get playbookRegistry(): PlaybookRegistry {
    return this.#playbooks.registry;
  }

  readonly registerPlaybookBundle: LoadPlaybooks["registerPlaybookBundle"] = (
    ...input
  ) => this.#playbooks.registerPlaybookBundle(...input);
  readonly registerOperations: LoadPlaybooks["registerOperations"] = (
    ...input
  ) => this.#playbooks.registerOperations(...input);
  readonly listContributors: ListContributions["listContributors"] = (
    ...input
  ) => this.#contributions.listContributors(...input);
  readonly checkContributor: ListContributions["checkContributor"] = (
    ...input
  ) => this.#contributions.checkContributor(...input);
  readonly listOperations: ListContributions["listOperations"] = (...input) =>
    this.#contributions.listOperations(...input);
  readonly listResultFields: ListContributions["listResultFields"] = (
    ...input
  ) => this.#contributions.listResultFields(...input);
  readonly listPlaybooks: ListContributions["listPlaybooks"] = (...input) =>
    this.#contributions.listPlaybooks(...input);
  readonly runOperation: RunOperation["runOperation"] = (...input) =>
    this.#operations.runOperation(...input);
  readonly validateInitiative: Validate["validateInitiative"] = (...input) =>
    this.#validate.validateInitiative(...input);
  readonly getSnapshot: ReadSnapshot["getSnapshot"] = (...input) =>
    this.#snapshot.getSnapshot(...input);

  // --- Workspace ---

  readonly checkVersions: CheckVersions["checkVersions"] = (...input) =>
    this.#versions.checkVersions(...input);
  readonly checkLocalData: CheckVersions["checkLocalData"] = (...input) =>
    this.#versions.checkLocalData(...input);
  readonly listInitiatives: ManageInitiatives["listInitiatives"] = (...input) =>
    this.#initiatives.listInitiatives(...input);
  readonly listRefusedInitiatives: ManageInitiatives["listRefusedInitiatives"] =
    (...input) => this.#initiatives.listRefusedInitiatives(...input);
  readonly getOpenInitiativeId: ManageInitiatives["getOpenInitiativeId"] = (
    ...input
  ) => this.#initiatives.getOpenInitiativeId(...input);
  readonly findInitiative: ManageInitiatives["findInitiative"] = (...input) =>
    this.#initiatives.findInitiative(...input);
  readonly getInitiative: ManageInitiatives["getInitiative"] = (...input) =>
    this.#initiatives.getInitiative(...input);
  readonly createInitiative: ManageInitiatives["createInitiative"] = (
    ...input
  ) => this.#initiatives.createInitiative(...input);
  readonly updateInitiative: ManageInitiatives["updateInitiative"] = (
    ...input
  ) => this.#initiatives.updateInitiative(...input);
  readonly openInitiative: ManageInitiatives["openInitiative"] = (...input) =>
    this.#initiatives.openInitiative(...input);
  readonly deleteInitiative: ManageInitiatives["deleteInitiative"] = (
    ...input
  ) => this.#initiatives.deleteInitiative(...input);
  readonly getOutline: ReadContent["getOutline"] = (...input) =>
    this.#content.getOutline(...input);
  readonly getContextFor: ReadContent["getContextFor"] = (...input) =>
    this.#content.getContextFor(...input);
  readonly listTemplates: ReadContent["listTemplates"] = (...input) =>
    this.#content.listTemplates(...input);
  readonly listPages: ReadContent["listPages"] = (...input) =>
    this.#content.listPages(...input);
  readonly getPage: ReadContent["getPage"] = (...input) =>
    this.#content.getPage(...input);
  readonly listRecords: ReadContent["listRecords"] = (...input) =>
    this.#content.listRecords(...input);
  readonly listCollections: ReadContent["listCollections"] = (...input) =>
    this.#content.listCollections(...input);
  readonly getRecord: ReadContent["getRecord"] = (...input) =>
    this.#content.getRecord(...input);
  readonly findChanged: ReadContent["findChanged"] = (...input) =>
    this.#content.findChanged(...input);
  readonly listIterations: ReadContent["listIterations"] = (...input) =>
    this.#content.listIterations(...input);
  readonly getImpact: ReadImpact["getImpact"] = (...input) =>
    this.#impact.getImpact(...input);
  readonly search: Search["search"] = (...input) =>
    this.#search.search(...input);
  readonly upsertPage: SavePage["upsertPage"] = (...input) =>
    this.#pages.upsertPage(...input);
  readonly patchPage: SavePage["patchPage"] = (...input) =>
    this.#pages.patchPage(...input);
  readonly movePage: SavePage["movePage"] = (...input) =>
    this.#pages.movePage(...input);
  readonly deletePage: SavePage["deletePage"] = (...input) =>
    this.#pages.deletePage(...input);
  readonly scaffoldMissingTemplates: SavePage["scaffoldMissingTemplates"] = (
    ...input
  ) => this.#pages.scaffoldMissingTemplates(...input);
  readonly upsertRecord: SaveRecord["upsertRecord"] = (...input) =>
    this.#records.upsertRecord(...input);
  readonly deleteRecord: SaveRecord["deleteRecord"] = (...input) =>
    this.#records.deleteRecord(...input);
  readonly markArtifactsReconciled: Reconcile["markArtifactsReconciled"] = (
    ...input
  ) => this.#reconcile.markArtifactsReconciled(...input);
  readonly closeIteration: CloseIteration["closeIteration"] = (...input) =>
    this.#iterations.closeIteration(...input);

  // --- Agents ---

  listRoleSettings(): Promise<Readonly<Record<string, EffectiveSettings>>> {
    return this.#roles.listRoleSettings();
  }

  readonly changeSharedSettings: ManageRoles["changeSharedSettings"] = (
    ...input
  ) => this.#roles.changeSharedSettings(...input);
  readonly changeRoleTools: ManageRoles["changeRoleTools"] = (...input) =>
    this.#roles.changeRoleTools(...input);
  readonly savePersonalSettings: ManageRoles["savePersonalSettings"] = (
    ...input
  ) => this.#roles.savePersonalSettings(...input);
  readonly getKnownTools: ManageRoles["getKnownTools"] = (...input) =>
    this.#roles.getKnownTools(...input);
  readonly changeKnownTools: ManageRoles["changeKnownTools"] = (...input) =>
    this.#roles.changeKnownTools(...input);
  readonly listRoles: ManageRoles["listRoles"] = (...input) =>
    this.#roles.listRoles(...input);
  readonly setActiveAgents: ManageInstances["setActiveAgents"] = (...input) =>
    this.#instances.setActiveAgents(...input);
  readonly freePlaces: ManageInstances["freePlaces"] = (...input) =>
    this.#instances.freePlaces(...input);
  readonly forgetInstances: ManageInstances["forgetInstances"] = (...input) =>
    this.#instances.forgetInstances(...input);
  readonly getActiveAgents: ManageInstances["getActiveAgents"] = (...input) =>
    this.#instances.getActiveAgents(...input);
  readonly getActiveAgentsOf: ManageInstances["getActiveAgentsOf"] = (
    ...input
  ) => this.#instances.getActiveAgentsOf(...input);
  readonly setProjectPlace: HoldProjectFiles["setProjectPlace"] = (...input) =>
    this.#files.setProjectPlace(...input);
  readonly takeProjectFiles: HoldProjectFiles["takeProjectFiles"] = (
    ...input
  ) => this.#files.takeProjectFiles(...input);
  /** Tasks of this initiative that wait for a built-in agent. */
  readonly listWaitingForAgents: RouteTasks["waitingForAgents"] = (...input) =>
    this.#routing.waitingForAgents(...input);
  readonly listExternalAgents: ManageExternalAgents["listExternalAgents"] = (
    ...input
  ) => this.#external.listExternalAgents(...input);
  readonly announceExternalAgent: ManageExternalAgents["announceExternalAgent"] =
    (...input) => this.#external.announceExternalAgent(...input);
  readonly changeExternalAgent: ManageExternalAgents["changeExternalAgent"] = (
    ...input
  ) => this.#external.changeExternalAgent(...input);
  readonly forgetExternalAgent: ManageExternalAgents["forgetExternalAgent"] = (
    ...input
  ) => this.#external.forgetExternalAgent(...input);
  readonly stayForNext: ManageExternalAgents["stayForNext"] = (...input) =>
    this.#external.stayForNext(...input);
  readonly listSavedKeys: ManageKeys["listSavedKeys"] = (...input) =>
    this.#keys.listSavedKeys(...input);
  readonly changeSavedKeys: ManageKeys["changeSavedKeys"] = (...input) =>
    this.#keys.changeSavedKeys(...input);
  readonly listKeysOfDeleted: ManageKeys["listKeysOfDeleted"] = (...input) =>
    this.#keys.listKeysOfDeleted(...input);
  readonly forgetKeysOfDeleted: ManageKeys["forgetKeysOfDeleted"] = (
    ...input
  ) => this.#keys.forgetKeysOfDeleted(...input);

  // --- Signals ---

  readonly addComment: Comments["addComment"] = (...input) =>
    this.#comments.addComment(...input);
  readonly replyToComment: Comments["replyToComment"] = (...input) =>
    this.#comments.replyToComment(...input);
  readonly updateComment: Comments["updateComment"] = (...input) =>
    this.#comments.updateComment(...input);
  readonly deleteComment: Comments["deleteComment"] = (...input) =>
    this.#comments.deleteComment(...input);
  readonly sendQueuedComments: Comments["sendQueuedComments"] = (...input) =>
    this.#comments.sendQueuedComments(...input);
  readonly emitSignal: SendSignal["send"] = (...input) =>
    this.#send.send(...input);
  readonly cancelSignal: SendSignal["cancel"] = (...input) =>
    this.#send.cancel(...input);
  readonly sendTasksAgain: SendSignal["sendAgain"] = (...input) =>
    this.#send.sendAgain(...input);
  readonly chooseTaskAgent: SendSignal["chooseTaskAgent"] = (...input) =>
    this.#send.chooseTaskAgent(...input);
  readonly sendCommentAgain: SendSignal["sendCommentAgain"] = (...input) =>
    this.#send.sendCommentAgain(...input);
  readonly claimNextSignal: ClaimTasks["claimNext"] = (...input) =>
    this.#claims.claimNext(...input);
  readonly renewSignalClaim: ClaimTasks["renew"] = (...input) =>
    this.#claims.renew(...input);
  readonly releaseSignal: ClaimTasks["release"] = (...input) =>
    this.#claims.release(...input);
  readonly checkTasks: ClaimTasks["check"] = (...input) =>
    this.#claims.check(...input);
  readonly startMessage: ClaimTasks["startMessage"] = (...input) =>
    this.#claims.startMessage(...input);
  readonly finishTasks: FinishTasks["finish"] = (...input) =>
    this.#finish.finish(...input);
  readonly finishSignal: FinishTasks["finishSignal"] = (...input) =>
    this.#finish.finishSignal(...input);
  /** True if a task continues once an agent receives this record, such as an awaited record with a reply. */
  readonly isAwaited: (collection: string, id: string) => Promise<boolean> = (
    collection,
    id,
  ) => this.#read.isAwaited({ collection, id });
  /** Ids of the origins of this kind that an agent has, or can still pick up. */
  readonly listUnfinishedOrigins: ReadSignals["unfinishedOrigins"] = (
    ...input
  ) => this.#read.unfinishedOrigins(...input);
  /** The series that an origin still belongs to, because its last task was not done. */
  readonly findOpenSeries: ReadSignals["openSeries"] = (...input) =>
    this.#read.openSeries(...input);
  readonly listUnfinishedTasks: ReadSignals["listUnfinishedTasks"] = (
    ...input
  ) => this.#read.listUnfinishedTasks(...input);
  readonly whyGone: ReadSignals["whyGone"] = (...input) =>
    this.#read.whyGone(...input);
  readonly listOriginOverview: ReadSignals["listOriginOverview"] = (...input) =>
    this.#read.listOriginOverview(...input);
  readonly readOriginChanges: ReadSignals["readOriginChanges"] = (...input) =>
    this.#read.readOriginChanges(...input);
  readonly markInboxRead: ManageInbox["markRead"] = (...input) =>
    this.#inbox.markRead(...input);
  readonly deleteInboxItem: ManageInbox["delete"] = (...input) =>
    this.#inbox.delete(...input);
  readonly clearInbox: ManageInbox["clear"] = (...input) =>
    this.#inbox.clear(...input);
  readonly ask: AskUser["ask"] = (...input) => this.#ask.ask(...input);
  readonly readAnswers: AskUser["readAnswers"] = (...input) =>
    this.#ask.readAnswers(...input);

  reply(collection: string, id: string, reply: UserReply): Promise<void>;
  reply(id: string, reply: UserReply): Promise<void>;
  reply(
    collectionOrId: string,
    idOrReply: string | UserReply,
    maybeReply?: UserReply,
  ): Promise<void> {
    return typeof idOrReply === "string"
      ? this.#ask.reply(collectionOrId, idOrReply, maybeReply as UserReply)
      : this.#ask.reply(collectionOrId, idOrReply);
  }
}
