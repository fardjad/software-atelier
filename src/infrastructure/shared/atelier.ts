/** Connects the use cases to their adapters and to each other. */

import {
  freeKeptPlaces,
  HoldProjectFiles,
  leaveFiles,
  ManageExternalAgents,
  ManageInstances,
  ManageKeys,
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
  SendSignal,
  Settlement,
} from "../../application/signals/index.ts";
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
  readonly readImpact: ReadImpact;
  readonly manageInitiatives: ManageInitiatives;
  readonly savePage: SavePage;
  readonly saveRecord: SaveRecord;
  readonly reconcile: Reconcile;
  readonly closeIteration: CloseIteration;
  readonly search: Search;
  readonly runOperation: RunOperation;
  readonly validate: Validate;
  readonly manageRoles: ManageRoles;
  readonly routeTasks: RouteTasks;
  readonly holdProjectFiles: HoldProjectFiles;
  readonly manageInstances: ManageInstances;
  readonly manageExternalAgents: ManageExternalAgents;
  readonly manageKeys: ManageKeys;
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

  const notify = (reason: string) => contentChanges.notify(reason);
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
  const readImpact = new ReadImpact({ content });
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
  const manageInitiatives = new ManageInitiatives({
    store: repo,
    host: { change, notify },
    playbooks: loadPlaybooks,
    lifecycle,
  });
  const savePage = new SavePage({
    store: repo,
    host: { change, notify },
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
    host: { change, notify },
    playbooks: loadPlaybooks,
  });
  const closeIteration = new CloseIteration({
    store: repo,
    content,
    host: { changeSource, notify },
    playbooks: loadPlaybooks,
    records: saveRecord,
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
    host: { inInitiative, currentPlaybook, roles },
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
      notify,
      roles,
      allRoles: () => registry.allRoles(),
      requireInitiative: (id) => manageInitiatives.requireInitiative(id),
    },
  });
  const manageKeys = new ManageKeys(repo);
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
  const settlement = new Settlement(repo, finishHost, routeTasks);
  const finishTasks = new FinishTasks({
    store: repo,
    host: finishHost,
    routing: routeTasks,
    places: { freePlaces: freeKeptPlaces, leave: leaveFiles },
    settlement,
    changes: options.changes,
  });
  const sendSignal = new SendSignal({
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
      of: (signals) => routeTasks.of(signals),
      leftFiles: (claimId) => holdProjectFiles.leftFiles(claimId),
    },
    queue: readSignals,
  });
  const claimTasks = new ClaimTasks({
    store: repo,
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
    host: {
      notify,
      change,
      changeSource,
      getPage,
      send: (input) => sendSignal.send(input),
    },
  });
  const manageInbox = new ManageInbox({ store: repo, host: { notify } });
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
    agents: {
      holdups: () => routeTasks.holdups(),
      listExternalAgents: () => manageExternalAgents.listExternalAgents(),
    },
    contributions: listContributions,
    playbooks: {
      activeBundle: (id) => loadPlaybooks.activeBundle(id),
      roles: (id) => registry.roles(id),
    },
  });
  const runOperation = new RunOperation({
    host: { change },
    claims: claimTasks,
    operations: listContributions,
    content: {
      snapshot: content.snapshot,
      applyChangeSet: (edits) => applyChangeSet.apply(parseChangeSet(edits)),
      reconcileWith: (alignments) => reconcile.reconcileWith(alignments),
    },
    signals: {
      sendTask: (task) => sendSignal.emitOnce(task),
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
    readImpact,
    manageInitiatives,
    savePage,
    saveRecord,
    reconcile,
    closeIteration,
    search,
    runOperation,
    validate,
    manageRoles,
    routeTasks,
    holdProjectFiles,
    manageInstances,
    manageExternalAgents,
    manageKeys,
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
}: UseCases): Atelier {
  return {
    getSnapshot: readSnapshot.getSnapshot.bind(readSnapshot),
    getRecord: readContent.getRecord.bind(readContent),
    upsertRecord: saveRecord.upsertRecord.bind(saveRecord),
    deleteRecord: saveRecord.deleteRecord.bind(saveRecord),
    updateInitiative:
      manageInitiatives.updateInitiative.bind(manageInitiatives),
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
