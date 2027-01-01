/** Connects the use cases to their adapters and to each other. */

import {
  freeKeptPlaces,
  HoldProjectFiles,
  leaveFiles,
  ManageExternalAgents,
  ManageInstances,
  ManageModelKeys,
  ManageRoles,
  RouteTasks,
} from "../../application/agents/index.ts";
import {
  type DiagramSyntaxValidator,
  ListContributions,
  LoadPlaybooks,
  PlaybookRegistry,
  ReadSnapshot,
  RunOperation,
  Validate,
} from "../../application/extending/index.ts";
import type { Atelier } from "../../application/index.ts";
import {
  AskUser,
  ClaimTasks,
  Comments,
  FinishTasks,
  ManageInbox,
  ReadSignals,
  Senders,
  SendSignal,
  Settlement,
} from "../../application/signals/index.ts";
import {
  ApplyChangeSet,
  Archive,
  CheckVersions,
  ContentChanges,
  DeletePages,
  ManageInitiatives,
  PHASES,
  parseChangeSet,
  ReadContent,
  Reconcile,
  SavePage,
  SaveRecord,
  Search,
  Unarchive,
} from "../../application/workspace/index.ts";

import type { ChangeOrigin, PlaybookBundle } from "../../model/index.ts";
import type {
  AtelierChanges,
  AtelierEvents,
  AtelierRepository,
} from "./atelier-adapters.ts";

export interface AtelierOptions {
  readonly diagramValidator?: DiagramSyntaxValidator;
  readonly playbooks?: readonly PlaybookBundle[];
  readonly registry?: PlaybookRegistry;
  /** Where the changes made through these use cases come from. */
  readonly origin?: ChangeOrigin;
  /** Finds out what agents changed. Without it, only they say so. */
  readonly changes?: AtelierChanges;
}

export interface UseCases {
  readonly contentChanges: ContentChanges;
  readonly checkVersions: CheckVersions;
  readonly loadPlaybooks: LoadPlaybooks;
  readonly listContributions: ListContributions;
  readonly readSnapshot: ReadSnapshot;
  readonly readContent: ReadContent;
  readonly manageInitiatives: ManageInitiatives;
  readonly savePage: SavePage;
  readonly saveRecord: SaveRecord;
  readonly reconcile: Reconcile;
  readonly archive: Archive;
  readonly unarchive: Unarchive;
  readonly deletePages: DeletePages;
  readonly search: Search;
  readonly runOperation: RunOperation;
  readonly validate: Validate;
  readonly manageRoles: ManageRoles;
  readonly routeTasks: RouteTasks;
  readonly holdProjectFiles: HoldProjectFiles;
  readonly manageInstances: ManageInstances;
  readonly manageExternalAgents: ManageExternalAgents;
  readonly manageModelKeys: ManageModelKeys;
  readonly finishTasks: FinishTasks;
  readonly sendSignal: SendSignal;
  readonly claimTasks: ClaimTasks;
  readonly readSignals: ReadSignals;
  readonly comments: Comments;
  readonly manageInbox: ManageInbox;
  readonly askUser: AskUser;
  readonly store: Pick<AtelierRepository, "runExclusive" | "readTogether">;
}

export function createUseCases(
  repo: AtelierRepository,
  events: AtelierEvents,
  options: AtelierOptions = {},
): UseCases {
  const loadPlaybooks = new LoadPlaybooks({
    store: repo,
    registry: options.registry ?? new PlaybookRegistry(options.playbooks ?? []),
  });
  const { registry } = loadPlaybooks;
  // Made before the signals use cases that do its work, because they need it in turn.
  const lifecycle = { refreshStored: () => settlement.refreshStored() };
  const contentChanges = new ContentChanges({
    store: repo,
    playbooks: loadPlaybooks,
    events,
    lifecycle,
    origin: options.origin ?? "cli",
  });

  const notify = (reason: string, happened?: string) =>
    contentChanges.notify(reason, happened);
  const actor = () => contentChanges.actor();
  const inInitiative = <T>(id: string, fn: () => Promise<T>) =>
    contentChanges.inInitiative(id, fn);
  const change = <T>(fn: () => Promise<T>) => contentChanges.change(fn);
  const changeSource = <T>(fn: () => Promise<T>) =>
    contentChanges.changeSource(fn);
  const assertWritable = () => contentChanges.assertWritable();
  const author = () => contentChanges.author();
  const currentPlaybook = () => loadPlaybooks.currentPlaybook();
  const actionOwners = () => listContributions.actionOwners();
  const getPage = (slug: string) => readContent.getPage(slug);
  const content = { snapshot: () => readSnapshot.getSnapshot() };

  const checkVersions = new CheckVersions({ store: repo });
  const listContributions = new ListContributions({
    store: repo,
    registry,
    playbooks: loadPlaybooks,
  });
  const readContent = new ReadContent({
    content,
    store: repo,
    playbooks: loadPlaybooks,
  });
  const search = new Search({ content, playbooks: loadPlaybooks });
  const validate = new Validate({
    content,
    playbooks: {
      activeCollections: (id) => loadPlaybooks.activeCollections(id),
      validators: (id) => registry.validators(id),
      roles: (id) => registry.roles(id),
    },
    diagrams: options.diagramValidator,
  });
  const reaches = {
    reaches: (localName: string) => contentChanges.reaches(localName),
    reachesAll: () => contentChanges.reachesAll(),
    person: () => contentChanges.person(),
  };
  const manageInitiatives = new ManageInitiatives({
    store: repo,
    host: { change, notify, actor, ...reaches },
    playbooks: loadPlaybooks,
    lifecycle,
  });
  const savePage = new SavePage({
    store: repo,
    host: { change, notify, actor },
    playbooks: loadPlaybooks,
  });
  const saveRecord = new SaveRecord({
    store: repo,
    content,
    host: { changeSource, notify, author },
    playbooks: loadPlaybooks,
    check: loadPlaybooks,
  });
  const applyChangeSet = new ApplyChangeSet({
    store: repo,
    content,
    host: { notify, author },
    playbooks: loadPlaybooks,
    check: loadPlaybooks,
    lifecycle,
  });
  const reconcile = new Reconcile({
    store: repo,
    host: { change, notify, actor },
    playbooks: loadPlaybooks,
  });
  const archive = new Archive({
    store: repo,
    content,
    host: { changeSource, notify, author },
    playbooks: loadPlaybooks,
    records: saveRecord,
  });
  const deletePages = new DeletePages({
    store: repo,
    content,
    host: { changeSource, notify, author },
    playbooks: loadPlaybooks,
  });
  const unarchive = new Unarchive({
    store: repo,
    content,
    host: { changeSource, notify, author },
    playbooks: loadPlaybooks,
  });
  const manageRoles = new ManageRoles({
    store: repo,
    host: {
      notify,
      change,
      rolesOf: (playbookId) => registry.roles(playbookId),
    },
  });
  const roles = () => manageRoles.listRoles();
  const routeTasks = new RouteTasks({
    store: repo,
    host: {
      login: () => contentChanges.login(),
      inInitiative,
      currentPlaybook,
      roles,
    },
  });
  const holdProjectFiles = new HoldProjectFiles({
    store: repo,
    host: { notify, inInitiative },
    routing: routeTasks,
    changes: options.changes,
  });
  const manageInstances = new ManageInstances({
    store: repo,
    host: { notify },
    files: holdProjectFiles,
  });
  const manageExternalAgents = new ManageExternalAgents({
    store: repo,
    host: {
      hasLogin: () => contentChanges.login() !== undefined,
      actor,
      may: (need) => contentChanges.may(need),
      notify,
      roles,
      allRoles: () => registry.allRoles(),
      requireInitiative: (id) => manageInitiatives.requireInitiative(id),
    },
  });
  const manageModelKeys = new ManageModelKeys(repo);
  const readSignals = new ReadSignals({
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
      await saveRecord.upsertRecord(collection, data, id);
    },
  };
  const senders = new Senders({
    login: () => contentChanges.login(),
    actor,
    workingOn: () => contentChanges.workingOn(),
    mayIn: (initiative, need) => contentChanges.mayIn(initiative, need),
    findInitiative: (id) => manageInitiatives.findInitiative(id),
  });
  const settlement = new Settlement(repo, finishHost, routeTasks, senders);
  const finishTasks = new FinishTasks({
    store: repo,
    senders,
    host: finishHost,
    routing: routeTasks,
    places: { freePlaces: freeKeptPlaces, leave: leaveFiles },
    settlement,
    changes: options.changes,
  });
  const sendSignal = new SendSignal({
    store: repo,
    senders,
    host: {
      notify,
      change,
      inInitiative,
      currentPlaybook,
      roles,
      assertWritable,
    },
    lifecycle: settlement,
    agents: {
      of: (signals) => routeTasks.of(signals),
      findAgent: (name, sending) => routeTasks.findAgent(name, sending),
      checkChoice: (id, sending) => routeTasks.checkChoice(id, sending),
      leftFiles: (claimId) => holdProjectFiles.leftFiles(claimId),
    },
    queue: readSignals,
  });
  const claimTasks = new ClaimTasks({
    store: repo,
    senders,
    host: {
      notify,
      inInitiative,
      currentPlaybook,
      assertWritable,
      actionOwners,
    },
    routing: routeTasks,
    files: holdProjectFiles,
    lifecycle: settlement,
    context: {
      overview: (kind) => readSignals.overview(kind),
      changes: options.changes,
    },
  });
  const comments = new Comments({
    store: repo,
    senders,
    host: {
      notify,
      change,
      changeSource,
      actor,
      may: (need) => contentChanges.may(need),
      getPage,
      send: (input) => sendSignal.send(input),
    },
  });
  const manageInbox = new ManageInbox({
    store: repo,
    host: { notify, person: () => contentChanges.person() },
  });
  const askUser = new AskUser({
    store: repo,
    host: {
      getPage,
      upsertRecord: (collection, data, id) =>
        saveRecord.upsertRecord(collection, data, id),
      playbook: async () =>
        loadPlaybooks.activeBundle(
          (await readSnapshot.getSnapshot()).playbook.id,
        ),
      checkTasks: (claimId, taskIds) => claimTasks.check(claimId, taskIds),
      finishTasks: (input) => finishTasks.finish(input),
    },
  });
  const readSnapshot = new ReadSnapshot({
    store: repo,
    initiatives: manageInitiatives,
    person: () => contentChanges.person(),
    agents: {
      holdups: () => routeTasks.holdups(),
      listExternalAgents: () => manageExternalAgents.listExternalAgents(),
    },
    contributions: listContributions,
    playbooks: {
      activeBundle: (id) => loadPlaybooks.activeBundle(id),
      roles: (id) => registry.roles(id),
    },
    senders: {
      login: () => contentChanges.login(),
      queuedByOthers: (all) => comments.queuedByOthers(all),
    },
  });
  const runOperation = new RunOperation({
    host: {
      change,
      withSaves: (saves, fn) => contentChanges.withSaves(saves, fn),
      checkSaveOf: (ids) => contentChanges.checkSaveOf(ids),
    },
    claims: claimTasks,
    operations: listContributions,
    content: {
      snapshot: content.snapshot,
      applyChangeSet: (edits) => applyChangeSet.apply(parseChangeSet(edits)),
      reconcileWith: (alignments) => reconcile.reconcileWith(alignments),
    },
    signals: {
      sendTask: (task, follows) => sendSignal.emitOnce(task, follows),
      listTasks: () => readSignals.listTasks(),
      noteSaved: (origin, ids) => finishTasks.noteSaved(origin, ids),
      noteAligned: (origin, aligned) =>
        finishTasks.noteAligned(origin, aligned),
      noteChanged: (claimId, ids) => finishTasks.noteChanged(claimId, ids),
    },
  });

  return {
    contentChanges,
    checkVersions,
    loadPlaybooks,
    listContributions,
    readSnapshot,
    readContent,
    manageInitiatives,
    savePage,
    saveRecord,
    reconcile,
    archive,
    unarchive,
    deletePages,
    search,
    runOperation,
    validate,
    manageRoles,
    routeTasks,
    holdProjectFiles,
    manageInstances,
    manageExternalAgents,
    manageModelKeys,
    finishTasks,
    sendSignal,
    claimTasks,
    readSignals,
    comments,
    manageInbox,
    askUser,
    store: repo,
  };
}

/** Adapters a library caller gives a program instead of passing wired use cases. */
export interface AtelierInputs {
  readonly repo: AtelierRepository;
  readonly events: AtelierEvents;
  readonly atelierOptions?: AtelierOptions;
}

export function resolveUseCases(
  input: { readonly useCases: UseCases } | AtelierInputs,
): UseCases {
  return "useCases" in input
    ? input.useCases
    : createUseCases(input.repo, input.events, input.atelierOptions);
}

/** Limits a Playbook or extension to the public application interface. */
export function atelierFor({
  readSnapshot,
  readContent,
  saveRecord,
  manageInitiatives,
  runOperation,
  store,
  sendSignal,
  readSignals,
  contentChanges,
}: UseCases): Atelier {
  return {
    getSnapshot: readSnapshot.getSnapshot.bind(readSnapshot),
    getRecord: readContent.getRecord.bind(readContent),
    upsertRecord: async (collection, ...rest) => {
      contentChanges.checkSave([collection]);
      return saveRecord.upsertRecord(collection, ...rest);
    },
    deleteRecord: async (collection, id) => {
      contentChanges.checkSave([collection]);
      return saveRecord.deleteRecord(collection, id);
    },
    updateInitiative: async (patch) => {
      if (patch.agentLimitPerDay !== undefined) contentChanges.checkAdmin();
      contentChanges.checkSave(
        Object.keys(patch).map((key) =>
          key === "enabledPhases" ? PHASES : null,
        ),
      );
      return manageInitiatives.updateInitiative(patch);
    },
    runOperation: runOperation.runOperation.bind(runOperation),
    runExclusive: store.runExclusive.bind(store),
    emitSignal: sendSignal.send.bind(sendSignal),
    isAwaited: (collection, id) => readSignals.isAwaited({ collection, id }),
    listUnfinishedOrigins: readSignals.unfinishedOrigins.bind(readSignals),
    findOpenSeries: readSignals.openSeries.bind(readSignals),
  };
}

/** Creates the public application interface using the caller's adapters. */
export function createAtelier(
  repo: AtelierRepository,
  events: AtelierEvents,
  options?: AtelierOptions,
): Atelier {
  return atelierFor(createUseCases(repo, events, options));
}
