import { AsyncLocalStorage } from "node:async_hooks";
import {
  type ActiveAgents,
  type ArchivedPhaseSnapshot,
  type ArtifactId,
  AtelierSearchIndex,
  applyMarkdownPatches,
  assertRevision,
  buildSearchRecords,
  type ChangeOrigin,
  type ChangeSet,
  type ChangeSetResult,
  type CollectionRecord,
  type CollectionSpec,
  type Comment,
  checkIterationChoice,
  computePageRevision,
  computeRecordRevision,
  type DependencyEvaluationInput,
  type DocsExplorerReport,
  type EffectiveSettings,
  type ExternalAgent,
  type ExternalAgentProfile,
  type ExternalAgentState,
  evaluateValidation,
  extractMermaidBlocks,
  type Initiative,
  type InitiativeSummary,
  type Iteration,
  type IterationPage,
  type IterationSearchEntry,
  isSignalClaimExpired,
  type MarkdownPatchHunk,
  missingPlaybook,
  type NewTask,
  normalizeEnabledPhases,
  type Operation,
  type OperationConflict,
  type OperationResult,
  type OriginOverview,
  type OwnedOperation,
  type Page,
  type PageTemplate,
  type PageType,
  type PersonalSettings,
  type PhaseId,
  type Playbook,
  type PlaybookBundle,
  pageArtifactId,
  type ResultField,
  type RoleCatalog,
  type RoleSettings,
  readableIdFrom,
  reconcileArtifactsWith,
  recordArtifactBaseline,
  recordArtifactId,
  recordClosedIteration,
  recordSavedArtifacts,
  type SearchHit,
  type SearchResultGroup,
  type SearchScopeFilter,
  type Signal,
  type SignalTarget,
  selectRelevantCollectionRecords,
  startingPage,
  suggestIteration,
  type TaskOrigin,
  toIterationPage,
  type UserMessage,
  type UserReply,
  type ValidationReport,
  validatorsOf,
  withoutLinksTo,
} from "../model/index.ts";
import {
  freeKeptPlaces,
  HoldProjectFiles,
  type KnownTools,
  leaveFiles,
  ManageExternalAgents,
  ManageInstances,
  ManageKeys,
  ManageRoles,
  RouteTasks,
  type ToolSettings,
  type WaitingTask,
} from "./agents/index.ts";
import {
  type Contributor,
  contributorOf,
  OtherPlaybookError,
} from "./contributors.ts";
import { contributorIdProblem } from "./core-commands.ts";
import { InitiativeNotFoundError, RecordIdError } from "./initiative-errors.ts";
import { parseChangeSet } from "./operations/apply-change-set.ts";
import { PlaybookRegistry } from "./playbook-registry.ts";
import type { ChangeTracker } from "./ports/change-tracker.ts";
import type { DiagramSyntaxValidator } from "./ports/diagram-validator.ts";
import type { EventBus } from "./ports/event-bus.ts";
import type {
  InitiativeRef,
  InitiativeSnapshot,
  RefusedInitiative,
  Repository,
} from "./ports/repository.ts";
import {
  AskUser,
  type ClaimedWork,
  ClaimTasks,
  Comments,
  type FinishInput,
  type FinishOutcome,
  FinishTasks,
  type HeldTask,
  type InstanceClaimant,
  ManageInbox,
  openInbox,
  ReadSignals,
  SendSignal,
  Settlement,
} from "./signals/index.ts";

function makeId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
}

function nowIso(): string {
  return new Date().toISOString();
}

export interface CompactOutline {
  readonly initiative: {
    readonly id: string;
    readonly title: string;
    readonly goal: string;
    readonly playbookId: string;
    readonly enabledPhases: readonly PhaseId[];
  };
  readonly pages: readonly {
    readonly slug: string;
    readonly phase: PhaseId;
    readonly pageType: PageType;
    readonly title: string;
    readonly summary: string;
    readonly state: string;
  }[];
  readonly collections: Readonly<Record<string, number>>;
  readonly drift: {
    readonly driftedCount: number;
    readonly upToDateCount: number;
  };
  readonly iterations: number;
}

function assertName(name: string): void {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(name)) {
    throw new Error(
      `"${name}" can only have letters, digits, dots, hyphens, and underscores.`,
    );
  }
}

interface PageInput {
  readonly slug: string;
  readonly phase: PhaseId;
  readonly pageType?: PageType;
  readonly order?: number;
  readonly parentSlug?: string | null;
  readonly dependsOn?: readonly string[];
  readonly title: string;
  readonly summary: string;
  readonly guidance?: string;
  readonly body: string;
}

/** Fills in everything the caller left out. */
function preparePage(input: PageInput, existing: Page | undefined): Page {
  const nextParent =
    input.parentSlug === null
      ? undefined
      : (input.parentSlug ?? existing?.parentSlug);
  const nextDeps =
    input.dependsOn !== undefined ? input.dependsOn : existing?.dependsOn;

  return {
    slug: input.slug,
    phase: input.phase,
    pageType: input.pageType ?? existing?.pageType ?? "note",
    order: input.order ?? existing?.order ?? 100,
    ...(nextParent ? { parentSlug: nextParent } : {}),
    ...(nextDeps && nextDeps.length > 0 ? { dependsOn: nextDeps } : {}),
    title: input.title,
    summary: input.summary,
    ...(input.guidance !== undefined
      ? input.guidance
        ? { guidance: input.guidance }
        : {}
      : existing?.guidance
        ? { guidance: existing.guidance }
        : {}),
    body: input.body,
    updatedAt: nowIso(),
  };
}

export class AtelierService {
  readonly #repo: Repository;
  readonly #events: EventBus;
  readonly #diagramValidator: DiagramSyntaxValidator | undefined;
  readonly #registry: PlaybookRegistry;
  readonly #origin: ChangeOrigin;
  readonly #roles: ManageRoles;
  readonly #routing: RouteTasks;
  readonly #files: HoldProjectFiles;
  readonly #instances: ManageInstances;
  readonly #external: ManageExternalAgents;
  readonly #keys: ManageKeys;
  readonly #settlement: Settlement;
  readonly #finish: FinishTasks;
  readonly #send: SendSignal;
  readonly #claims: ClaimTasks;
  readonly #read: ReadSignals;
  readonly #comments: Comments;
  readonly #inbox: ManageInbox;
  readonly #ask: AskUser;
  readonly #changes: ChangeTracker | undefined;
  readonly #initiativeNamed = new AsyncLocalStorage<boolean>();
  readonly #byAgent = new AsyncLocalStorage<readonly UserMessage[]>();

  constructor(
    repo: Repository,
    events: EventBus,
    optionsOrValidator?:
      | DiagramSyntaxValidator
      | {
          readonly diagramValidator?: DiagramSyntaxValidator;
          readonly playbooks?: readonly PlaybookBundle[];
          readonly registry?: PlaybookRegistry;
          /** Where the changes made through this service come from. */
          readonly origin?: ChangeOrigin;
          /** Finds out what agents changed. Without it, only they say so. */
          readonly changes?: ChangeTracker;
        },
  ) {
    this.#repo = repo;
    this.#events = events;
    if (
      optionsOrValidator &&
      "validateMermaidBlocks" in optionsOrValidator &&
      typeof optionsOrValidator.validateMermaidBlocks === "function"
    ) {
      this.#diagramValidator = optionsOrValidator;
      this.#registry = new PlaybookRegistry();
      this.#origin = "cli";
    } else {
      const opts = optionsOrValidator as
        | {
            readonly diagramValidator?: DiagramSyntaxValidator;
            readonly playbooks?: readonly PlaybookBundle[];
            readonly registry?: PlaybookRegistry;
            readonly origin?: ChangeOrigin;
            readonly changes?: ChangeTracker;
          }
        | undefined;
      this.#origin = opts?.origin ?? "cli";
      this.#diagramValidator = opts?.diagramValidator;
      this.#registry =
        opts?.registry ?? new PlaybookRegistry(opts?.playbooks ?? []);
      this.#changes = opts?.changes;
    }
    const notify = (reason: string) => this.#notify(reason);
    const inInitiative = <T>(id: string, fn: () => Promise<T>) =>
      this.inInitiative(id, fn);
    const change = <T>(fn: () => Promise<T>) => this.#change(fn);
    const assertWritable = () => this.#assertWritable();
    const currentPlaybook = async () => {
      const { playbookId } = await this.#repo.getInitiative();
      return (await this.#hasPlaybook(playbookId))
        ? (this.#getActiveBundle(playbookId) ?? {})
        : null;
    };
    const getPage = (slug: string) => this.getPage(slug);
    this.#roles = new ManageRoles({
      store: repo,
      host: {
        notify,
        change,
        rolesOf: (playbookId) => this.#registry.roles(playbookId),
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
      changes: this.#changes,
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
        allRoles: () =>
          this.#registry
            .list()
            .flatMap((b) => this.#registry.roles(b.manifest.id).roles),
        requireInitiative: async (id) => {
          if (!(await repo.findInitiative(id))) {
            throw new InitiativeNotFoundError(id);
          }
        },
      },
    });
    this.#keys = new ManageKeys(repo);
    this.#read = new ReadSignals({
      store: repo,
      playbook: { currentPlaybook },
      changes: this.#changes,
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
    this.#settlement = new Settlement(repo, finishHost, this.#routing);
    this.#finish = new FinishTasks({
      store: repo,
      host: finishHost,
      routing: this.#routing,
      places: { freePlaces: freeKeptPlaces, leave: leaveFiles },
      settlement: this.#settlement,
      changes: this.#changes,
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
      lifecycle: this.#settlement,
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
        actionOwners: () => this.#actionOwners(),
      },
      routing: this.#routing,
      files: this.#files,
      lifecycle: this.#settlement,
      context: {
        overview: (kind) => this.#read.overview(kind),
        changes: this.#changes,
      },
    });
    this.#comments = new Comments({
      store: repo,
      host: {
        notify,
        change,
        changeSource: (fn) => this.#changeSource(fn),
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
          this.#getActiveBundle((await this.getSnapshot()).playbook.id),
        checkTasks: (claimId, taskIds) => this.checkTasks(claimId, taskIds),
        finishTasks: (input) => this.finishTasks(input),
      },
    });
    this.#syncBundlesToRepo();
  }

  /**
   * Holds the workspace write lock across a read-modify-write sequence. Every mutating method
   * already takes it, so use this only to combine a read with the write that depends on it.
   */
  runExclusive<T>(fn: () => Promise<T>): Promise<T> {
    return this.#repo.runExclusive(fn);
  }

  /**
   * Runs `fn`, which only reads, so that it sees each change completely or not at all. Use it if
   * several reads have to fit together. `fn` can run more than once.
   */
  readTogether<T>(fn: () => Promise<T>): Promise<T> {
    return this.#repo.readTogether(fn);
  }

  /**
   * Runs a change to the content of an initiative. Without its Playbook, Core does not know the
   * rules for that content, so nothing is saved.
   */
  #change<T>(fn: () => Promise<T>): Promise<T> {
    return this.runExclusive(async () => {
      await this.#assertWritable();
      await this.#assertInitiativeIsClear();
      return fn();
    });
  }

  /** Like `#change`, for changes that can withdraw or continue the work of an agent. */
  #changeSource<T>(fn: () => Promise<T>): Promise<T> {
    return this.#change(async () => {
      const result = await fn();
      await this.#settlement.refreshStored();
      return result;
    });
  }

  async #assertWritable(): Promise<void> {
    const { playbookId, title } = await this.#repo.getInitiative();
    if (await this.#hasPlaybook(playbookId)) return;
    throw new Error(
      `The Playbook "${playbookId}" is not loaded, so "${title}" can only be read. Fix the extension that provides it and try again.`,
    );
  }

  /**
   * Makes everything inside `fn` read and change this initiative, whichever one is open.
   */
  inInitiative<T>(id: string, fn: () => Promise<T>): Promise<T> {
    return this.#initiativeNamed.run(true, () =>
      this.#repo.runInInitiative(id, fn),
    );
  }

  /**
   * Runs `fn` as a built-in agent, which must not approve or answer anything for the user.
   * `messages` is what the user typed to it, and not what the agent says about that.
   */
  asAgent<T>(
    fn: () => Promise<T>,
    messages: readonly UserMessage[] = [],
  ): Promise<T> {
    return this.#byAgent.run(messages, fn);
  }

  #originNow(): ChangeOrigin {
    return this.#byAgent.getStore() ? "agent" : this.#origin;
  }

  /**
   * Rejects a change from the CLI that does not say which initiative it means while an agent
   * holds work from one that is not open. The change could otherwise reach the wrong initiative.
   */
  async #assertInitiativeIsClear(): Promise<void> {
    if (this.#originNow() === "browser" || this.#initiativeNamed.getStore())
      return;
    const openId = await this.#repo.getOpenInitiativeId();
    const now = Date.now();
    const held = (await this.#repo.listSignals()).find(
      (s) =>
        s.status === "claimed" &&
        !isSignalClaimExpired(s, now) &&
        s.initiativeId !== undefined &&
        s.initiativeId !== openId,
    );
    if (!held || openId === null) return;
    throw new Error(
      `An agent holds work from initiative "${held.initiativeId}", but "${openId}" is open. Add --initiative <id> to say which one you mean. Nothing was changed.`,
    );
  }

  async #hasPlaybook(playbookId: string | undefined): Promise<boolean> {
    if (!playbookId || this.#registry.get(playbookId)) return true;
    const declared = await this.#repo.listExtensionPlaybooks();
    return declared.some((p) => p.id === playbookId);
  }

  get playbookRegistry(): PlaybookRegistry {
    return this.#registry;
  }

  registerPlaybookBundle(bundle: PlaybookBundle): void {
    this.#registry.register(bundle);
    this.#syncBundlesToRepo();
  }

  registerOperations(owner: string, operations: readonly Operation[]): void {
    this.#registry.registerOperations(owner, operations);
  }

  /** What each Playbook and extension brings, in every initiative. */
  async listContributors(): Promise<readonly Contributor[]> {
    const known = this.#registry.contributors();
    // An extension can also describe a Playbook in a file, without any code.
    const declared = (await this.#repo.listExtensionPlaybooks()).filter(
      ({ id }) => !contributorIdProblem(id) && !this.#registry.get(id),
    );
    const inFiles = new Set(declared.map((p) => p.id));
    return [
      ...known.filter((c) => !inFiles.has(c.id)),
      ...declared.map((p) =>
        contributorOf(
          p.id,
          p,
          undefined,
          known.find((c) => c.id === p.id)?.operationsForAll,
        ),
      ),
    ];
  }

  /** Fails if the initiative does not use the Playbook that this belongs to. */
  async checkContributor(contributor: Contributor): Promise<void> {
    if (!contributor.playbookId) return;
    const initiative = await this.#repo.getInitiative();
    if (initiative.playbookId !== contributor.playbookId) {
      throw new OtherPlaybookError(contributor, initiative);
    }
  }

  /** The operations an agent can run in this initiative. */
  async listOperations(): Promise<readonly OwnedOperation[]> {
    const { playbookId } = await this.#repo.getInitiative();
    return this.#registry.operations(playbookId);
  }

  /** The result fields of the task origins of this initiative's Playbook. */
  async listResultFields(): Promise<readonly ResultField[]> {
    const { playbookId } = await this.#repo.getInitiative();
    const origins = this.#getActiveBundle(playbookId)?.taskOrigins ?? [];
    return origins.flatMap((origin) => origin.resultFields ?? []);
  }

  listRoleSettings(): Promise<Readonly<Record<string, EffectiveSettings>>> {
    return this.#roles.listRoleSettings();
  }

  changeSharedSettings(
    roleIds: readonly string[],
    change: (settings: RoleSettings) => Partial<RoleSettings>,
  ): Promise<Readonly<Record<string, EffectiveSettings>>> {
    return this.#roles.changeSharedSettings(roleIds, change);
  }

  changeRoleTools(
    roleIds: readonly string[],
    change: (tools: ToolSettings) => ToolSettings,
  ): Promise<Readonly<Record<string, EffectiveSettings>>> {
    return this.#roles.changeRoleTools(roleIds, change);
  }

  savePersonalSettings(
    roleId: string,
    settings: PersonalSettings,
  ): Promise<void> {
    return this.#roles.savePersonalSettings(roleId, settings);
  }

  getKnownTools(): Promise<KnownTools> {
    return this.#roles.getKnownTools();
  }

  changeKnownTools(
    change: (known: KnownTools) => KnownTools,
  ): Promise<boolean> {
    return this.#roles.changeKnownTools(change);
  }

  listRoles(): Promise<RoleCatalog> {
    return this.#roles.listRoles();
  }

  /**
   * Runs an operation while nobody else can change the workspace. An agent passes its claim, and
   * can change nothing once its work was withdrawn.
   */
  async runOperation(
    name: string,
    input: unknown,
    claimId?: string,
  ): Promise<OperationResult> {
    return this.#change(async () => {
      if (claimId) await this.#claims.assertHeld(claimId);
      const operations = await this.listOperations();
      const operation = operations.find((op) => op.name === name);
      if (!operation) {
        throw new Error(
          `There is no operation named "${name}" here. Available: ${operations.map((op) => op.name).join(", ") || "none"}.`,
        );
      }
      if (typeof input !== "object" || input === null || Array.isArray(input)) {
        throw new Error("The input of an operation must be a JSON object.");
      }
      return operation.run(input as Readonly<Record<string, unknown>>, {
        read: async () => {
          const snap = await this.getSnapshot();
          return {
            initiative: snap.initiative,
            pages: snap.pages,
            records: snap.records,
            drift: snap.drift,
            validation: snap.validation,
            iterations: snap.iterations,
            templates: snap.templates,
          };
        },
        applyChangeSet: async (changes) => {
          const result = await this.#applyChangeSet(parseChangeSet(changes));
          if (claimId) {
            const ids = result.saved.map((s) => s.id);
            await this.#finish.noteChanged(claimId, ids);
          }
          return result;
        },
        sendTask: (item) => this.#send.emitOnce(item),
        listTasks: () => this.#read.listTasks(),
        noteSaved: (origin, ids) => this.#finish.noteSaved(origin, ids),
        noteAligned: (origin, aligned) =>
          this.#finish.noteAligned(origin, aligned),
        reconcile: async (alignments) => {
          const snap = await this.getSnapshot();
          await this.#repo.saveDependencyBaseline(
            reconcileArtifactsWith(
              this.#dependencyInput(snap),
              await this.#repo.getDependencyBaseline(),
              alignments,
              nowIso(),
            ),
          );
          this.#notify("workspace-updated");
        },
      });
    });
  }

  #syncBundlesToRepo(): void {
    this.#repo.setPlaybookBundles?.(this.#registry.list());
  }

  /** The browser reads the files again when it hears this, so they have to be saved first. */
  #notify(reason: string): void {
    this.#repo.afterChange(() =>
      this.#events.publish({
        type: "workspace-updated",
        at: nowIso(),
        reason,
      }),
    );
  }

  #getActiveBundle(playbookId: string): PlaybookBundle | undefined {
    return this.#registry.get(playbookId) ?? this.#registry.defaultBundle();
  }

  #collections(playbookId: string): readonly CollectionSpec[] {
    const { id } = this.#getActiveBundle(playbookId)?.manifest ?? {};
    return id ? this.#registry.collections(id) : [];
  }

  #getCollectionSpec(
    playbookId: string,
    collection: string,
  ): CollectionSpec | undefined {
    return this.#collections(playbookId).find((c) => c.id === collection);
  }

  #dependencyInput(snap: InitiativeSnapshot): DependencyEvaluationInput {
    const bundle = this.#getActiveBundle(snap.playbook.id);
    return {
      pages: snap.pages,
      records: snap.records,
      collections: this.#collections(snap.playbook.id),
      templates: snap.templates,
      playbook: snap.playbook,
      ...(bundle?.alignment ? { alignmentPolicy: bundle.alignment } : {}),
    };
  }

  /** Call this after saving, with the snapshot from before the save. */
  async #recordSaved(
    before: InitiativeSnapshot,
    savedIds: readonly ArtifactId[],
  ): Promise<void> {
    const after = await this.#repo.getSnapshot();
    await this.#repo.saveDependencyBaseline(
      recordSavedArtifacts(
        this.#dependencyInput(before),
        this.#dependencyInput(after),
        await this.#repo.getDependencyBaseline(),
        savedIds,
        nowIso(),
      ),
    );
  }

  /**
   * Throws a `WorkspaceVersionError` if the stored data is older or newer than this program. A
   * program that keeps running has to ask again, because the branch can change.
   */
  checkVersions(): Promise<void> {
    return this.#repo.checkVersions();
  }

  /** Fails if nothing may be saved in the files of an initiative on this machine. */
  checkLocalData(localName: string): Promise<void> {
    return this.#repo.checkLocalData(localName);
  }

  getSnapshot(): Promise<InitiativeSnapshot> {
    return this.readTogether(() => this.#snapshot());
  }

  async #snapshot(): Promise<InitiativeSnapshot> {
    const [snapshot, holdups, active, external, playbookOf] = await Promise.all(
      [
        this.#repo.getSnapshot(),
        this.#routing.holdups(),
        this.#repo.getActiveAgents(),
        this.listExternalAgents(),
        this.#actionOwners(),
      ],
    );
    const entry = active[snapshot.initiative.id];
    const archive =
      this.#getActiveBundle(snapshot.playbook.id)?.archive ??
      snapshot.playbook.archive;
    let iterationSearchEntries:
      | Record<string, readonly IterationSearchEntry[]>
      | undefined;
    if (archive?.searchEntries) {
      for (const iteration of snapshot.iterations) {
        const entries = archive.searchEntries(iteration);
        if (entries?.length) {
          iterationSearchEntries ??= {};
          iterationSearchEntries[iteration.id] = entries;
        }
      }
    }
    return {
      ...snapshot,
      ...(iterationSearchEntries ? { iterationSearchEntries } : {}),
      inbox: openInbox(
        snapshot.inbox,
        snapshot.records,
        this.#getActiveBundle(snapshot.playbook.id),
      ),
      pages: snapshot.pages.map((page) => {
        const type = snapshot.templates.find((t) => t.id === page.pageType);
        return type?.playbook ? { ...page, playbook: type.playbook } : page;
      }),
      signals: snapshot.signals.map((signal) => ({
        ...signal,
        tasks: signal.tasks.map(playbookOf),
      })),
      agents: {
        catalog: this.#registry.roles(snapshot.playbook.id),
        running:
          entry && Date.parse(entry.expiresAt) > Date.now()
            ? entry.roles.map((a) => a.id)
            : [],
        external: external.filter(
          (a) => a.initiativeId === snapshot.initiative.id,
        ),
      },
      ...holdups,
    };
  }

  /** Adds the Playbook to a task if its action is from one. */
  async #actionOwners(): Promise<
    <T extends NewTask>(task: T) => T & { readonly playbook?: string }
  > {
    const contributors = await this.listContributors();
    return (task) => {
      const from = contributors.find((c) =>
        c.signalActions.includes(task.action),
      );
      return from ? { ...task, playbook: from.id } : task;
    };
  }

  async getOutline(): Promise<CompactOutline> {
    const snap = await this.getSnapshot();
    const counts: Record<string, number> = {};
    for (const [col, list] of Object.entries(snap.records)) {
      counts[col] = list.length;
    }
    return {
      initiative: {
        id: snap.initiative.id,
        title: snap.initiative.title,
        goal: snap.initiative.goal,
        playbookId: snap.initiative.playbookId,
        enabledPhases: snap.initiative.enabledPhases,
      },
      pages: snap.pages.map((p) => ({
        slug: p.slug,
        phase: p.phase,
        pageType: p.pageType,
        ...(p.playbook ? { playbook: p.playbook } : {}),
        title: p.title,
        summary: p.summary,
        state: snap.pageStates[p.slug] ?? "open",
      })),
      collections: counts,
      drift: {
        driftedCount: snap.drift.driftedCount,
        upToDateCount: snap.drift.upToDateCount,
      },
      iterations: snap.iterations.length,
    };
  }

  async getContextFor(artifactId: string): Promise<{
    readonly artifact: unknown;
    readonly driftNode: unknown;
    readonly directUpstreams: readonly string[];
    readonly directDownstreams: readonly string[];
    readonly relatedComments: readonly Comment[];
  }> {
    const snap = await this.getSnapshot();
    const normalizedId = artifactId.includes(":")
      ? artifactId
      : pageArtifactId(artifactId);
    const driftNode =
      snap.drift.nodes.find((n) => n.id === normalizedId) ?? null;

    let artifact: unknown = null;
    if (normalizedId.startsWith("page:")) {
      const slug = normalizedId.slice(5);
      artifact = snap.pages.find((p) => p.slug === slug) ?? null;
    } else if (normalizedId.startsWith("record:")) {
      const parts = normalizedId.split(":");
      const col = parts[1];
      const recId = parts.slice(2).join(":");
      if (col && recId) {
        artifact =
          (snap.records[col] ?? []).find((r) => r.id === recId) ?? null;
      }
    }

    const relatedComments = snap.comments.filter(
      (c) =>
        c.status !== "resolved" &&
        (c.target.id === artifactId ||
          c.target.id === normalizedId ||
          `page:${c.target.id}` === normalizedId),
    );

    return {
      artifact,
      // The rest of the node repeats what is already in this result.
      driftNode: driftNode && {
        drifted: driftNode.drifted,
        driftReasons: driftNode.driftReasons,
      },
      directUpstreams: driftNode?.directUpstreams ?? [],
      directDownstreams: driftNode?.directDownstreams ?? [],
      relatedComments,
    };
  }

  // --- Initiatives & Playbooks ---

  async listPlaybooks(): Promise<readonly Playbook[]> {
    return this.#repo.listPlaybooks();
  }

  async listTemplates(): Promise<readonly PageTemplate[]> {
    const snap = await this.getSnapshot();
    return snap.templates;
  }

  async listInitiatives(): Promise<readonly InitiativeSummary[]> {
    return this.#repo.listInitiatives();
  }

  listRefusedInitiatives(): Promise<readonly RefusedInitiative[]> {
    return this.#repo.listRefusedInitiatives();
  }

  /** Null if the workspace has no initiative. */
  getOpenInitiativeId(): Promise<string | null> {
    return this.#repo.getOpenInitiativeId();
  }

  /** Null if it is not here, for example because of another branch. */
  findInitiative(idOrName: string): Promise<InitiativeRef | null> {
    return this.#repo.findInitiative(idOrName);
  }

  async createInitiative(input: {
    readonly title: string;
    readonly goal?: string;
    readonly playbookId?: string;
    /** Without it, the id is made from the title. */
    readonly id?: string;
  }): Promise<Initiative> {
    const title = input.title.trim();
    if (!title) throw new Error("The initiative needs a title.");
    return this.runExclusive(async () => {
      const playbookId =
        input.playbookId ?? this.#registry.defaultBundle()?.manifest.id;
      const initiative = await this.#repo.createInitiative({
        title,
        goal: input.goal ?? "",
        ...(playbookId ? { playbookId } : {}),
        ...(input.id ? { id: input.id } : {}),
      });
      this.#notify("workspace-updated");
      return initiative;
    });
  }

  async openInitiative(id: string): Promise<Initiative> {
    return this.runExclusive(async () => {
      await this.#repo.openInitiative(id);
      this.#notify("workspace-updated");
      return this.#repo.getInitiative();
    });
  }

  async deleteInitiative(id: string): Promise<void> {
    return this.runExclusive(async () => {
      await this.#repo.deleteInitiative(id);
      await this.#settlement.refreshStored();
      this.#notify("workspace-updated");
    });
  }

  getInitiative(): Promise<Initiative> {
    return this.#repo.getInitiative();
  }

  async updateInitiative(patch: {
    readonly title?: string;
    readonly goal?: string;
    readonly enabledPhases?: readonly PhaseId[];
    /** Null removes the limit. */
    readonly agentLimitPerDay?: number | null;
  }): Promise<Initiative> {
    return this.#change(async () => {
      const snap = await this.getSnapshot();
      const { agentLimitPerDay: limitBefore, ...config } = snap.initiative;
      const limit =
        patch.agentLimitPerDay === undefined
          ? limitBefore
          : (patch.agentLimitPerDay ?? undefined);
      const orderedPhases = [...snap.playbook.phases]
        .sort((a, b) => a.order - b.order)
        .map((p) => p.id);
      const nextEnabled = patch.enabledPhases
        ? normalizeEnabledPhases(
            patch.enabledPhases,
            orderedPhases,
            snap.playbook.requiredPhases ?? [],
          )
        : snap.initiative.enabledPhases;

      const updated: Initiative = {
        ...config,
        ...(limit === undefined ? {} : { agentLimitPerDay: limit }),
        ...(patch.title !== undefined ? { title: patch.title } : {}),
        ...(patch.goal !== undefined ? { goal: patch.goal } : {}),
        enabledPhases: nextEnabled,
        updatedAt: nowIso(),
      };
      await this.#repo.saveInitiative(updated);
      this.#notify("workspace-updated");
      return updated;
    });
  }

  async scaffoldMissingTemplates(
    phaseFilter?: PhaseId,
  ): Promise<readonly Page[]> {
    return this.#change(async () => {
      const snap = await this.getSnapshot();
      const existingSlugs = new Set(snap.pages.map((p) => p.slug));
      const enabled = new Set(snap.initiative.enabledPhases);
      const created: Page[] = [];
      const now = nowIso();

      const missing = snap.templates.filter(
        (tpl) =>
          tpl.autoScaffold &&
          (phaseFilter
            ? tpl.defaultPhase === phaseFilter
            : enabled.has(tpl.defaultPhase)) &&
          !existingSlugs.has(tpl.defaultSlug),
      );
      const slugs = new Set([
        ...existingSlugs,
        ...missing.map((tpl) => tpl.defaultSlug),
      ]);
      for (const tpl of missing) {
        const page = startingPage(tpl, slugs, now);
        await this.#repo.savePage(page);
        created.push(page);
      }

      if (created.length > 0) {
        await this.#recordSaved(
          snap,
          created.map((p) => pageArtifactId(p.slug)),
        );
        this.#notify("page-updated");
      }
      return created;
    });
  }

  // --- Pages (Core Primitive) ---

  async listPages(phase?: PhaseId): Promise<readonly Page[]> {
    const snap = await this.getSnapshot();
    return phase ? snap.pages.filter((p) => p.phase === phase) : snap.pages;
  }

  async getPage(slug: string): Promise<Page | null> {
    const snap = await this.getSnapshot();
    return snap.pages.find((p) => p.slug === slug) ?? null;
  }

  async upsertPage(
    input: PageInput & {
      /** Reject the write unless this is still the stored revision. */
      readonly ifRevision?: string;
    },
  ): Promise<Page> {
    return this.#change(async () => {
      const snap = await this.getSnapshot();
      const existing = snap.pages.find((p) => p.slug === input.slug);
      assertRevision(
        `Page "${input.slug}"`,
        input.ifRevision,
        existing ? computePageRevision(existing) : null,
      );
      const page = preparePage(input, existing);
      await this.#repo.savePage(page);
      await this.#recordSaved(snap, [pageArtifactId(page.slug)]);
      this.#notify("page-updated");
      return { ...page, revision: computePageRevision(page) };
    });
  }

  async patchPage(
    slug: string,
    hunks: readonly MarkdownPatchHunk[],
    options: { readonly ifRevision?: string } = {},
  ): Promise<{
    readonly page: Page;
    readonly applied: number;
  }> {
    return this.#change(async () => {
      const existing = await this.getPage(slug);
      if (!existing) {
        throw new Error(`Page "${slug}" not found`);
      }
      assertRevision(
        `Page "${slug}"`,
        options.ifRevision,
        computePageRevision(existing),
      );
      const result = applyMarkdownPatches(existing.body, hunks);
      const saved = await this.upsertPage({
        slug: existing.slug,
        phase: existing.phase,
        pageType: existing.pageType,
        order: existing.order,
        parentSlug: existing.parentSlug ?? null,
        dependsOn: existing.dependsOn ?? [],
        title: existing.title,
        summary: existing.summary,
        ...(existing.guidance ? { guidance: existing.guidance } : {}),
        body: result.body,
        ...(options.ifRevision !== undefined
          ? { ifRevision: options.ifRevision }
          : {}),
      });
      return { page: saved, applied: result.hunksApplied };
    });
  }

  async movePage(input: {
    readonly slug: string;
    readonly phase: PhaseId;
    readonly parentSlug?: string | null;
    readonly order?: number;
  }): Promise<Page> {
    return this.#change(async () => {
      const existing = await this.getPage(input.slug);
      if (!existing) throw new Error(`Page "${input.slug}" not found`);
      return this.upsertPage({
        slug: existing.slug,
        phase: input.phase,
        pageType: existing.pageType,
        order: input.order ?? existing.order,
        parentSlug:
          input.parentSlug !== undefined
            ? input.parentSlug
            : (existing.parentSlug ?? null),
        dependsOn: existing.dependsOn ?? [],
        title: existing.title,
        summary: existing.summary,
        ...(existing.guidance ? { guidance: existing.guidance } : {}),
        body: existing.body,
      });
    });
  }

  async deletePage(slug: string): Promise<void> {
    return this.#change(async () => {
      await this.#repo.deletePage(slug);
      this.#notify("page-updated");
    });
  }

  // --- Uniform Playbook Record Collections (Core Primitive) ---

  async listRecords(
    collection: string,
    phase?: PhaseId,
  ): Promise<readonly CollectionRecord[]> {
    const snap = await this.getSnapshot();
    const list = snap.records[collection] ?? [];
    if (!phase) return list;
    const spec = this.#getCollectionSpec(snap.playbook.id, collection);
    return list.filter((rec) => {
      const recPhase =
        spec?.summarize(rec.data, rec.id).phase ??
        (typeof rec.data.phase === "string" ? rec.data.phase : undefined);
      return recPhase === phase;
    });
  }

  /** The collections that the Playbook of this initiative defines. */
  async listCollections(): Promise<readonly CollectionSpec[]> {
    const { playbookId } = await this.#repo.getInitiative();
    return this.#collections(playbookId);
  }

  async getRecord(
    collection: string,
    id: string,
  ): Promise<CollectionRecord | null> {
    return this.#repo.getRecord(collection, id);
  }

  async upsertRecord(
    collection: string,
    data: Readonly<Record<string, unknown>>,
    explicitId?: string,
    options: { readonly ifRevision?: string } = {},
  ): Promise<CollectionRecord> {
    return this.#changeSource(async () => {
      const snap = await this.getSnapshot();
      const spec = this.#getCollectionSpec(snap.playbook.id, collection);

      const id =
        spec?.cardinality === "singleton"
          ? (explicitId ?? "default")
          : (explicitId ??
            (typeof data.id === "string" && data.id.trim()
              ? data.id.trim()
              : spec?.idFrom
                ? await this.#idFromField(collection, spec.idFrom, data)
                : makeId(collection.slice(0, 4))));

      if (options.ifRevision !== undefined) {
        const stored = await this.#repo.getRecord(collection, id);
        assertRevision(
          `Record "${collection}/${id}"`,
          options.ifRevision,
          stored ? computeRecordRevision(stored) : null,
        );
      }

      const record = this.#prepareRecord(snap, collection, id, data);
      await this.#repo.saveRecord(collection, record);
      await this.#recordSaved(snap, [recordArtifactId(collection, id)]);
      this.#notify("workspace-updated");
      return { ...record, revision: computeRecordRevision(record) };
    });
  }

  /** Such as `retry-a-payment-twice` from a record's title. */
  async #idFromField(
    collection: string,
    field: string,
    data: Readonly<Record<string, unknown>>,
  ): Promise<string> {
    const text = data[field];
    const id = typeof text === "string" ? readableIdFrom(text) : "";
    if (!id) {
      throw new RecordIdError(
        `This needs a \`${field}\` with letters or digits, so that it can get an id from it. Or choose an id yourself.`,
      );
    }
    if (await this.#repo.getRecord(collection, id)) {
      throw new RecordIdError(
        `The id "${id}" from the ${field} is already taken in ${collection}. Choose another one.`,
      );
    }
    return id;
  }

  /** Validates a record and lets the Playbook check it, without saving it. */
  #prepareRecord(
    snap: Pick<
      InitiativeSnapshot,
      "playbook" | "pages" | "iterations" | "records" | "comments"
    >,
    collection: string,
    id: string,
    data: Readonly<Record<string, unknown>>,
  ): CollectionRecord {
    const spec = this.#getCollectionSpec(snap.playbook.id, collection);
    const now = nowIso();
    const candidate = {
      ...data,
      ...(spec?.cardinality !== "singleton" && !data.id ? { id } : {}),
      updatedAt: typeof data.updatedAt === "string" ? data.updatedAt : now,
    };
    const validated = spec ? spec.validate(candidate) : candidate;
    const checkSave = this.#getActiveBundle(snap.playbook.id)?.checkRecordSave;
    return {
      id,
      collection,
      data: checkSave
        ? checkSave({
            collection,
            id,
            input: data,
            data: validated,
            previous:
              snap.records[collection]?.find((r) => r.id === id) ?? null,
            pages: snap.pages,
            iterations: snap.iterations,
            records: snap.records,
            comments: snap.comments,
            origin: this.#originNow(),
            messages: this.#byAgent.getStore() ?? [],
          })
        : validated,
      updatedAt: now,
    };
  }

  /** Saves all of these edits, or none of them if one is not possible or uses an older revision. */
  async #applyChangeSet(changes: ChangeSet): Promise<ChangeSetResult> {
    const snap = await this.getSnapshot();
    const conflicts: OperationConflict[] = [];
    const pages = new Map<string, Page>();
    const records = new Map<string, CollectionRecord>();
    // Later edits see the earlier ones, including changes to records they depend on.
    let working = snap.records;

    const prepare = (
      on: ArtifactId,
      expected: string | undefined,
      current: string | null,
      edit: () => void,
    ) => {
      try {
        if (pages.has(on) || records.has(on)) {
          throw new Error("It is listed twice.");
        }
        if (expected === undefined && current !== null) {
          throw new Error("It already exists. Read it, and pass its revision.");
        }
        assertRevision(on, expected, current);
        edit();
      } catch (err) {
        conflicts.push({
          on,
          reason: err instanceof Error ? err.message : String(err),
          ...(current !== null && current !== expected
            ? { currentRevision: current }
            : {}),
        });
      }
    };

    for (const edit of changes.records ?? []) {
      const { collection, id } = edit;
      const stored = snap.records[collection]?.find((r) => r.id === id);
      const on = recordArtifactId(collection, id);
      prepare(
        on,
        edit.revision,
        stored ? computeRecordRevision(stored) : null,
        () => {
          if (!stored) assertName(id);
          if (!this.#getCollectionSpec(snap.playbook.id, collection)) {
            throw new Error(`There is no collection "${collection}".`);
          }
          if (Boolean(edit.data) === Boolean(edit.set)) {
            throw new Error("Pass either `data` or `set`.");
          }
          const record = this.#prepareRecord(
            { ...snap, records: working },
            collection,
            id,
            edit.data ?? {
              ...stored?.data,
              updatedAt: undefined,
              ...edit.set,
            },
          );
          records.set(on, record);
          working = {
            ...working,
            [collection]: [
              ...(working[collection] ?? []).filter((r) => r.id !== id),
              record,
            ],
          };
        },
      );
    }

    for (const edit of changes.pages ?? []) {
      const { slug, revision, patches, ...fields } = edit;
      const stored = snap.pages.find((p) => p.slug === slug);
      const on = pageArtifactId(slug);
      prepare(on, revision, stored ? computePageRevision(stored) : null, () => {
        if (!stored) assertName(slug);
        const phase = fields.phase ?? stored?.phase;
        const title = fields.title ?? stored?.title;
        if (!phase || !title) {
          throw new Error("A new page needs a `phase` and a `title`.");
        }
        if (!snap.playbook.phases.some((p) => p.id === phase)) {
          throw new Error(`There is no phase "${phase}".`);
        }
        if (patches && fields.body !== undefined) {
          throw new Error("Pass either `patches` or `body`.");
        }
        const body = fields.body ?? stored?.body ?? "";
        pages.set(
          on,
          preparePage(
            {
              ...fields,
              slug,
              phase,
              title,
              summary: fields.summary ?? stored?.summary ?? "",
              body: patches ? applyMarkdownPatches(body, patches).body : body,
            },
            stored,
          ),
        );
      });
    }

    if (conflicts.length > 0) return { conflicts, saved: [] };
    for (const record of records.values()) {
      await this.#repo.saveRecord(record.collection, record);
    }
    for (const page of pages.values()) await this.#repo.savePage(page);
    await this.#recordSaved(snap, [...records.keys(), ...pages.keys()]);
    await this.#settlement.refreshStored();
    this.#notify("workspace-updated");
    return {
      conflicts,
      saved: [
        ...Array.from(records, ([id, record]) => ({
          id,
          revision: computeRecordRevision(record),
        })),
        ...Array.from(pages, ([id, page]) => ({
          id,
          revision: computePageRevision(page),
        })),
      ],
    };
  }

  async deleteRecord(
    collection: string,
    id: string,
  ): Promise<{ readonly deleted: boolean }> {
    return this.#changeSource(async () => {
      const existing = await this.#repo.getRecord(collection, id);
      if (!existing) return { deleted: false };
      const { playbook, pages, iterations, records } = await this.getSnapshot();
      this.#getActiveBundle(playbook.id)?.checkRecordDelete?.({
        collection,
        record: existing,
        pages,
        iterations,
        records,
      });
      await this.#repo.deleteRecord(collection, id);
      this.#notify("workspace-updated");
      return { deleted: true };
    });
  }

  // --- Comments (Core Primitive, Open Target Kinds) ---

  addComment(input: Parameters<Comments["addComment"]>[0]): Promise<Comment> {
    return this.#comments.addComment(input);
  }

  /** The ids of the artifacts that do not have the given revision any more. */
  async findChanged(
    revisions: Readonly<Record<ArtifactId, string>>,
  ): Promise<readonly ArtifactId[]> {
    const { pages, records } = await this.getSnapshot();
    const current = new Map<ArtifactId, string>([
      ...pages.map(
        (p) => [pageArtifactId(p.slug), computePageRevision(p)] as const,
      ),
      ...Object.entries(records).flatMap(([collection, list]) =>
        list.map(
          (r) =>
            [
              recordArtifactId(collection, r.id),
              computeRecordRevision(r),
            ] as const,
        ),
      ),
    ]);
    return Object.keys(revisions).filter(
      (id) => current.get(id) !== revisions[id],
    );
  }

  replyToComment(
    id: string,
    input: { readonly body: string; readonly agent?: string },
  ): Promise<Comment> {
    return this.#comments.replyToComment(id, input);
  }

  updateComment(
    id: string,
    patch: Parameters<Comments["updateComment"]>[1],
  ): Promise<Comment> {
    return this.#comments.updateComment(id, patch);
  }

  deleteComment(id: string): Promise<void> {
    return this.#comments.deleteComment(id);
  }

  sendQueuedComments(target?: SignalTarget): Promise<Signal | null> {
    return this.#comments.sendQueuedComments(target);
  }

  // --- Signals & Inbox (Core Primitive) ---

  emitSignal(input: {
    readonly signalTarget?: SignalTarget;
    readonly tasks: readonly NewTask[];
  }): Promise<Signal> {
    return this.#send.send(input);
  }

  /** True if a task continues once an agent receives this record, such as an awaited record with a reply. */
  isAwaited(collection: string, id: string): Promise<boolean> {
    return this.#read.isAwaited({ collection, id });
  }

  /** Ids of the origins of this kind that an agent has, or can still pick up. */
  listUnfinishedOrigins(kind: string): Promise<readonly string[]> {
    return this.#read.unfinishedOrigins(kind);
  }

  /** The series that an origin still belongs to, because its last task was not done. */
  findOpenSeries(origin: TaskOrigin): Promise<string | undefined> {
    return this.#read.openSeries(origin);
  }

  claimNextSignal(
    ...input: Parameters<ClaimTasks["claimNext"]>
  ): ReturnType<ClaimTasks["claimNext"]> {
    return this.#claims.claimNext(...input);
  }

  renewSignalClaim(
    id: string,
    claimId: string,
    claimForMs?: number,
  ): Promise<Signal> {
    return this.#claims.renew(id, claimId, claimForMs);
  }

  releaseSignal(id: string, claimId?: string): Promise<Signal> {
    return this.#claims.release(id, claimId);
  }

  cancelSignal(id: string, taskId?: string): Promise<Signal> {
    return this.#send.cancel(id, taskId);
  }

  setActiveAgents(
    localName: string,
    active: Omit<ActiveAgents, "expiresAt"> | null,
    ttlMs?: number,
  ): Promise<void> {
    return this.#instances.setActiveAgents(localName, active, ttlMs);
  }

  setProjectPlace(claimId: string, take: boolean): Promise<string | null> {
    return this.#files.setProjectPlace(claimId, take);
  }

  takeProjectFiles(
    claimId: string,
  ): Promise<{ readonly wait?: string; readonly note?: string }> {
    return this.#files.takeProjectFiles(claimId);
  }

  startMessage(
    message: string,
    claimForMs: number,
    by: Pick<InstanceClaimant, "agent" | "instance">,
  ): Promise<ClaimedWork> {
    return this.#claims.startMessage(message, claimForMs, by);
  }

  freePlaces(taskIds: readonly string[]): Promise<void> {
    return this.#instances.freePlaces(taskIds);
  }

  forgetInstances(initiativeId: string): Promise<void> {
    return this.#instances.forgetInstances(initiativeId);
  }

  /** Tasks of this initiative that wait for a built-in agent. */
  listWaitingForAgents(): Promise<readonly WaitingTask[]> {
    return this.#routing.waitingForAgents();
  }

  listExternalAgents(): Promise<readonly ExternalAgentState[]> {
    return this.#external.listExternalAgents();
  }

  announceExternalAgent(
    agent: Omit<ExternalAgent, "listeningUntil" | "before">,
    ttlMs?: number,
  ): Promise<ExternalAgent> {
    return this.#external.announceExternalAgent(agent, ttlMs);
  }

  changeExternalAgent(
    id: string,
    profile: ExternalAgentProfile,
  ): Promise<void> {
    return this.#external.changeExternalAgent(id, profile);
  }

  forgetExternalAgent(id: string): Promise<void> {
    return this.#external.forgetExternalAgent(id);
  }

  stayForNext(claimId: string): Promise<ExternalAgent | undefined> {
    return this.#external.stayForNext(claimId);
  }

  getActiveAgents(): Promise<Readonly<Record<string, ActiveAgents>>> {
    return this.#instances.getActiveAgents();
  }

  getActiveAgentsOf(localName: string): Promise<ActiveAgents | null> {
    return this.#instances.getActiveAgentsOf(localName);
  }

  listSavedKeys(localName: string): Promise<readonly string[]> {
    return this.#keys.listSavedKeys(localName);
  }

  changeSavedKeys(
    localName: string,
    change: {
      readonly add?: readonly string[];
      readonly remove?: readonly string[];
    },
  ): Promise<void> {
    return this.#keys.changeSavedKeys(localName, change);
  }

  listKeysOfDeleted(): Promise<Readonly<Record<string, readonly string[]>>> {
    return this.#keys.listKeysOfDeleted();
  }

  forgetKeysOfDeleted(
    localName: string,
    names: readonly string[],
  ): Promise<void> {
    return this.#keys.forgetKeysOfDeleted(localName, names);
  }

  checkTasks(
    claimId: string,
    taskIds: readonly string[],
  ): Promise<readonly HeldTask[]> {
    return this.#claims.check(claimId, taskIds);
  }

  finishTasks(input: FinishInput): Promise<FinishOutcome> {
    return this.#finish.finish(input);
  }

  ask(input: Parameters<AskUser["ask"]>[0]): ReturnType<AskUser["ask"]> {
    return this.#ask.ask(input);
  }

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

  listUnfinishedTasks(): Promise<ReadonlySet<string>> {
    return this.#read.listUnfinishedTasks();
  }

  whyGone(taskIds: readonly string[]): Promise<string | null> {
    return this.#read.whyGone(taskIds);
  }

  readAnswers(records: readonly CollectionRecord[]): Promise<string> {
    return this.#ask.readAnswers(records);
  }

  listOriginOverview(): Promise<readonly OriginOverview[]> {
    return this.#read.listOriginOverview();
  }

  readOriginChanges(
    origin: OriginOverview,
    only?: string,
  ): Promise<string | null> {
    return this.#read.readOriginChanges(origin, only);
  }

  finishSignal(id: string, summary: string, claimId?: string): Promise<Signal> {
    return this.#finish.finishSignal(id, summary, claimId);
  }

  sendTasksAgain(
    signalId: string,
    taskIds?: readonly string[],
    agent?: string,
  ): Promise<Signal> {
    return this.#send.sendAgain(signalId, taskIds, agent);
  }

  chooseTaskAgent(
    signalId: string,
    taskId: string,
    agent: string,
  ): Promise<Signal> {
    return this.#send.chooseTaskAgent(signalId, taskId, agent);
  }

  sendCommentAgain(commentId: string, agent?: string): Promise<Signal> {
    return this.#send.sendCommentAgain(commentId, agent);
  }

  markInboxRead(id?: string): Promise<void> {
    return this.#inbox.markRead(id);
  }

  deleteInboxItem(id: string): Promise<void> {
    return this.#inbox.delete(id);
  }

  clearInbox(): Promise<void> {
    return this.#inbox.clear();
  }

  // --- Drift & Alignment (Core Primitive + Playbook Policy) ---

  async markArtifactsReconciled(ids?: readonly ArtifactId[]): Promise<{
    readonly reconciled: readonly ArtifactId[];
    readonly driftedCount: number;
    readonly upToDateCount: number;
  }> {
    return this.#change(async () => {
      const snap = await this.getSnapshot();
      const leftOut = new Map(
        snap.drift.nodes.flatMap((n) =>
          n.noReconcile ? [[n.id, n.noReconcile] as const] : [],
        ),
      );
      const named = ids?.find((id) => leftOut.has(id));
      if (named) {
        throw new Error(
          `Nothing was reconciled, because Reconcile leaves out "${named}". ${leftOut.get(named)}`,
        );
      }
      const targetIds =
        ids && ids.length > 0
          ? ids
          : snap.drift.nodes.map((n) => n.id).filter((id) => !leftOut.has(id));
      await this.#repo.saveDependencyBaseline(
        recordArtifactBaseline(
          this.#dependencyInput(snap),
          await this.#repo.getDependencyBaseline(),
          targetIds,
          nowIso(),
        ),
      );
      const updated = await this.#repo.getSnapshot();
      this.#notify("workspace-updated");
      return {
        reconciled: targetIds,
        driftedCount: updated.drift.driftedCount,
        upToDateCount: updated.drift.upToDateCount,
      };
    });
  }

  // --- Core Archive Lifecycle Contract ---

  /**
   * Moves pages into a new iteration: these, or everything that is settled. Pages that belong
   * together only move together.
   */
  async closeIteration(
    summary?: string,
    slugs?: readonly string[],
  ): Promise<Iteration> {
    return this.#changeSource(async () => {
      const snap = await this.getSnapshot();
      const bundle = this.#getActiveBundle(snap.playbook.id);
      const archivePolicy = bundle?.archive ?? snap.playbook.archive;

      const wanted = slugs ?? suggestIteration(snap, {});
      if (!slugs && wanted.length === 0) {
        throw new Error(
          "No settled archivable pages ready to close. Finish or reconcile the pages first, as the rules of the Playbook say.",
        );
      }
      const {
        pages: leaving,
        copies,
        groups,
      } = checkIterationChoice(snap, wanted);
      const remainingPages = snap.pages.filter((p) => !leaving.includes(p));

      const pagesByPhase: Record<PhaseId, IterationPage[]> = {};
      for (const p of [...leaving, ...copies]) {
        const bucket = pagesByPhase[p.phase] ?? [];
        bucket.push({
          ...toIterationPage(p),
          ...(copies.includes(p) ? { copy: true as const } : {}),
        });
        pagesByPhase[p.phase] = bucket;
      }

      const phaseSnapshots: ArchivedPhaseSnapshot[] = [...snap.playbook.phases]
        .sort((a, b) => a.order - b.order)
        .map((ph) => ({
          id: ph.id,
          label: ph.label,
          order: ph.order,
          ...(archivePolicy?.stageConnectors?.[ph.id]
            ? { connectorLabel: archivePolicy.stageConnectors[ph.id] }
            : {}),
        }));

      // Declarative collection auto-snapshot by page relevance
      const collectionsSnapshot: Record<string, readonly string[]> = {};
      const specs = this.#collections(snap.playbook.id);
      const requestedCols = new Set<string>([
        ...(archivePolicy?.snapshotCollections ?? []),
        ...specs
          .filter((s) => s.archiveRelevance && s.archiveRelevance !== "none")
          .map((s) => s.id),
      ]);
      for (const colId of requestedCols) {
        const spec = specs.find((s) => s.id === colId);
        const list = snap.records[colId] ?? [];
        const mode = spec?.archiveRelevance ?? "referenced-by-pages";
        if (mode === "all") {
          collectionsSnapshot[colId] = list.map((r) => r.id);
        } else if (mode === "referenced-by-pages") {
          collectionsSnapshot[colId] = selectRelevantCollectionRecords(
            list,
            [...leaving, ...copies],
            spec?.summarize,
          ).map((r) => r.id);
        }
      }

      // Optional Playbook onCloseIteration hook (deterministic cleanup / custom artifacts)
      let customArtifacts: Readonly<Record<string, unknown>> | undefined;
      if (archivePolicy?.onCloseIteration) {
        const hookResult = await archivePolicy.onCloseIteration({
          pagesToArchive: leaving,
          copies,
          groups,
          remainingPages,
          iterations: snap.iterations,
          records: snap.records,
          collections: specs,
          playbook: snap.playbook,
          upsertRecord: async (col, id, data) => {
            await this.upsertRecord(col, data, id);
          },
          deleteRecord: async (col, id) => {
            await this.deleteRecord(col, id);
          },
        });
        if (hookResult.collections) {
          Object.assign(collectionsSnapshot, hookResult.collections);
        }
        if (hookResult.artifacts) {
          customArtifacts = hookResult.artifacts;
        }
      }

      const nextNumber =
        snap.iterations.reduce((max, it) => Math.max(max, it.number), 0) + 1;
      const closedAt = nowIso();
      const count = leaving.length + copies.length;
      const iteration: Iteration = {
        id: makeId("iter"),
        number: nextNumber,
        closedAt,
        summary:
          summary?.trim() ||
          `Iteration #${nextNumber} (${count} page${count === 1 ? "" : "s"})`,
        pagesByPhase,
        phaseSnapshots,
        ...(Object.keys(collectionsSnapshot).length > 0
          ? { collections: collectionsSnapshot }
          : {}),
        ...(customArtifacts ? { artifacts: customArtifacts } : {}),
      };

      await this.#repo.saveIteration(iteration);
      const gone = new Set(leaving.map((p) => p.slug));
      for (const slug of gone) await this.#repo.deletePage(slug);
      // A new page with one of these slugs would otherwise get their links.
      for (const page of remainingPages) {
        const next = withoutLinksTo(gone, page);
        if (next !== page) await this.#repo.savePage(next);
      }
      await this.#repo.saveDependencyBaseline(
        recordClosedIteration(
          this.#dependencyInput(snap),
          this.#dependencyInput(await this.#repo.getSnapshot()),
          await this.#repo.getDependencyBaseline(),
          nowIso(),
        ),
      );

      this.#notify("workspace-updated");
      return iteration;
    });
  }

  async listIterations(): Promise<readonly Iteration[]> {
    const snap = await this.getSnapshot();
    return snap.iterations;
  }

  // --- Validation (Core + Playbook Validators + Optional Mermaid Parser) ---

  async validateInitiative(): Promise<ValidationReport> {
    const snap = await this.getSnapshot();
    const _bundle = this.#getActiveBundle(snap.playbook.id);
    const mermaidBlocks = extractMermaidBlocks(snap.pages);
    const mermaidFailures =
      this.#diagramValidator && mermaidBlocks.length > 0
        ? await this.#diagramValidator.validateMermaidBlocks(mermaidBlocks)
        : [];

    return evaluateValidation({
      ...missingPlaybook(snap.initiative, snap.playbook),
      workspaceWarnings: snap.validation.issues.filter(
        (issue) =>
          issue.foundBy === "core" && issue.code === "unfinished-change",
      ),
      pages: snap.pages,
      templates: snap.templates,
      playbook: snap.playbook,
      records: snap.records,
      collections: this.#collections(snap.playbook.id),
      comments: snap.comments,
      runningCommentIds: new Set(
        snap.signals
          .flatMap((s) => s.tasks)
          .filter((t) => t.status === "running")
          .flatMap((t) => {
            const ids: string[] = [];
            if (t.origin?.kind === "comment") ids.push(t.origin.id);
            if (typeof t.metadata?.commentId === "string") {
              ids.push(t.metadata.commentId);
            }
            return ids;
          }),
      ),
      iterations: snap.iterations,
      mermaidFailures,
      playbookValidators: validatorsOf(this.#registry.list(), snap.playbook.id),
      roles: this.#registry.roles(snap.playbook.id),
    });
  }

  // --- Search (Core: Docs + Pages + Generic Collections + Comments + Archive) ---

  async search(
    query: string,
    filter: SearchScopeFilter = {},
    docsReport?: DocsExplorerReport | null,
  ): Promise<{
    readonly hits: readonly SearchHit[];
    readonly groups: readonly SearchResultGroup[];
  }> {
    const snap = await this.getSnapshot();
    const records = buildSearchRecords({
      docs: docsReport ?? null,
      initiative: {
        initiativeId: snap.initiative.id,
        pages: snap.pages,
        records: snap.records,
        collections: this.#collections(snap.playbook.id),
        comments: snap.comments,
        iterations: snap.iterations,
        ...(snap.iterationSearchEntries
          ? { iterationSearchEntries: snap.iterationSearchEntries }
          : {}),
      },
    });
    const index = new AtelierSearchIndex(records);
    return {
      hits: index.search(query, filter),
      groups: index.searchGrouped(query, filter),
    };
  }
}
