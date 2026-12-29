import { AsyncLocalStorage } from "node:async_hooks";
import {
  type ActiveAgents,
  type ArchivedPhaseSnapshot,
  type ArtifactId,
  AtelierSearchIndex,
  type AwaitedRecordSupport,
  anchorInSavedPage,
  applyMarkdownPatches,
  assertRevision,
  awaitedRecordOf,
  awaitedRecordSupports,
  buildSearchRecords,
  type ChangeOrigin,
  type ChangeSet,
  type ChangeSetResult,
  type CollectionRecord,
  type CollectionSpec,
  type Comment,
  type CommentContext,
  type CommentTarget,
  checkIterationChoice,
  computePageRevision,
  computeRecordRevision,
  DEFAULT_CLAIM_MS,
  type DependencyEvaluationInput,
  type DocsExplorerReport,
  type EffectiveSettings,
  EXTERNAL_AGENT_ID,
  type ExternalAgent,
  type ExternalAgentProfile,
  type ExternalAgentState,
  effectiveSettings,
  evaluateValidation,
  externalAgentStatus,
  extractMermaidBlocks,
  extractPageHeadings,
  type ImpactOutcome,
  type Initiative,
  type InitiativeSummary,
  type Iteration,
  type IterationPage,
  isAwaitedRecordSettled,
  isSignalClaimExpired,
  isTaskFinal,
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
  type RecordedMeasure,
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
  type StoredImpact,
  selectRelevantCollectionRecords,
  startingPage,
  suggestIteration,
  type TaskOrigin,
  threadOf,
  toIterationPage,
  type UserMessage,
  type UserReply,
  type UserRequest,
  type UserRequestSupport,
  userRequestSupportOf,
  type ValidationReport,
  validatorsOf,
  waitingFor,
  withoutLinksTo,
} from "../model/index.ts";
import type { KnownTools, ToolSettings } from "./agent-tools.ts";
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
import { personalSettingsSchema, roleSettingsSchema } from "./role-settings.ts";
import {
  type ClaimedWork,
  type FinishInput,
  type FinishOutcome,
  type HeldTask,
  SignalTasks,
  type WaitingTask,
} from "./signal-tasks.ts";
import type { Claimant, InstanceClaimant } from "./task-routing.ts";
import { threadFor } from "./threads.ts";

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

export interface SignalContextBundle {
  readonly targetSlug?: string;
  readonly targetTitle?: string;
  readonly targetSummary?: string;
  readonly targetHeadings?: readonly string[];
  readonly directUpstreams?: readonly string[];
  readonly directDownstreams?: readonly string[];
}

/** A slug or an id becomes a file name, so it is checked before anything is saved. */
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

/** Long enough for a short restart of the web app. */
const ACTIVE_AGENTS_TTL_MS = 60_000;
const isSameProfile = (a: ExternalAgentProfile, b: ExternalAgentProfile) =>
  a.name === b.name &&
  [...(a.roles ?? [])].sort().join() === [...(b.roles ?? [])].sort().join();

/** A listener that says nothing for this long is gone. */
export const LISTENING_TTL_MS = 30_000;

/** Now, or right after the last comment, because the time decides their order. */
/** The size of the window only helps an agent if the comment is about a place on the screen. */
function contextFor(
  target: CommentTarget,
  context: CommentContext,
): CommentContext {
  if (
    context.selfDev ||
    target.kind === "ui-element" ||
    target.kind === "screen-region"
  ) {
    return context;
  }
  const { viewport: _, ...rest } = context;
  return rest;
}

const timeAfter = (comments: readonly Comment[]): string => {
  const now = Date.now();
  const last = Math.max(
    0,
    ...comments
      .map((c) => Date.parse(c.createdAt))
      // The clock of somebody else can be wrong.
      .filter((time) => time < now + 1000),
  );
  return new Date(Math.max(now, last + 1)).toISOString();
};

export class AtelierService {
  readonly #repo: Repository;
  readonly #events: EventBus;
  readonly #diagramValidator: DiagramSyntaxValidator | undefined;
  readonly #registry: PlaybookRegistry;
  readonly #origin: ChangeOrigin;
  readonly #tasks: SignalTasks;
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
    this.#tasks = new SignalTasks({
      repo,
      changes: this.#changes,
      notify: (reason) => this.#notify(reason),
      inInitiative: (id, fn) => this.inInitiative(id, fn),
      assertWritable: () => this.#assertWritable(),
      roles: () => this.listRoles(),
      currentPlaybook: async () => {
        const { playbookId } = await this.#repo.getInitiative();
        return (await this.#hasPlaybook(playbookId))
          ? (this.#getActiveBundle(playbookId) ?? {})
          : null;
      },
      upsertRecord: async (collection, id, data) => {
        await this.upsertRecord(collection, data, id);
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
      await this.#tasks.refreshStored();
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

  /** The settings of every role, with your own choices and where each value comes from. */
  listRoleSettings(): Promise<Readonly<Record<string, EffectiveSettings>>> {
    return this.readTogether(() => this.#roleSettings());
  }

  async #roleSettings(): Promise<Readonly<Record<string, EffectiveSettings>>> {
    const { roles } = await this.listRoles();
    const [shared, personal] = await Promise.all([
      this.#repo.getSharedRoleSettings(),
      this.#repo.getPersonalRoleSettings(),
    ]);
    return Object.fromEntries(
      roles.map((role) => [
        role.id,
        effectiveSettings(role, shared[role.id], personal[role.id]),
      ]),
    );
  }

  /** Changes what everyone gets for some roles, or nothing if `change` throws for one. */
  async changeSharedSettings(
    roleIds: readonly string[],
    change: (settings: RoleSettings) => Partial<RoleSettings>,
  ): Promise<Readonly<Record<string, EffectiveSettings>>> {
    return this.#change(async () => {
      const all = await this.listRoleSettings();
      const next = roleIds.map((id) => {
        const own = all[id];
        if (!own) throw new Error(`There is no role "${id}".`);
        const merged = roleSettingsSchema.parse({
          ...own.shared,
          ...change(own.shared),
        });
        if (merged.min > merged.max) {
          throw new Error("The minimum of instances is above the maximum.");
        }
        // Values that nobody changed stay unset, so a later version can change their default.
        const changed = Object.entries(merged).filter(
          ([key, value]) =>
            !Bun.deepEquals(value, own.shared[key as keyof RoleSettings]),
        );
        return { id, changed: Object.fromEntries(changed) };
      });
      const saved = await this.#repo.getSharedRoleSettings();
      for (const { id, changed } of next) {
        if (Object.keys(changed).length === 0) continue;
        await this.#repo.saveSharedRoleSettings(id, {
          ...saved[id],
          ...changed,
        });
      }
      this.#notify("role-settings-updated");
      return this.listRoleSettings();
    });
  }

  /**
   * Changes what some roles may use, or nothing if `change` throws for one. Skills and MCP
   * servers are for everyone, and extensions of Pi only for you.
   */
  async changeRoleTools(
    roleIds: readonly string[],
    change: (tools: ToolSettings) => ToolSettings,
  ): Promise<Readonly<Record<string, EffectiveSettings>>> {
    return this.#change(async () => {
      const all = await this.listRoleSettings();
      const next = roleIds.map((id) => {
        const own = all[id];
        if (!own) throw new Error(`There is no role "${id}".`);
        const { skillsOff, mcpTools } = own.shared;
        const { extensionsOn } = own.settings;
        return {
          id,
          own,
          tools: change({ skillsOff, mcpTools, extensionsOn }),
        };
      });
      const saved = await this.#repo.getSharedRoleSettings();
      for (const { id, own, tools } of next) {
        const { extensionsOn, ...shared } = tools;
        const changed = Object.entries(shared).filter(
          ([key, value]) =>
            !Bun.deepEquals(value, own.shared[key as keyof typeof shared]),
        );
        if (changed.length > 0) {
          await this.#repo.saveSharedRoleSettings(id, {
            ...saved[id],
            ...Object.fromEntries(changed),
          });
        }
        if (!Bun.deepEquals(extensionsOn, own.settings.extensionsOn)) {
          const { extensionsOn: _before, ...personal } = own.personal;
          await this.#repo.savePersonalRoleSettings(id, {
            ...personal,
            ...(extensionsOn.length > 0 ? { extensionsOn } : {}),
          });
        }
      }
      this.#notify("role-settings-updated");
      return this.listRoleSettings();
    });
  }

  /** Saves your own settings. A missing model or thinking level means the shared one. */
  async savePersonalSettings(
    roleId: string,
    settings: PersonalSettings,
  ): Promise<void> {
    await this.#change(async () => {
      if (!(await this.listRoleSettings())[roleId]) {
        throw new Error(`There is no role "${roleId}".`);
      }
      await this.#repo.savePersonalRoleSettings(
        roleId,
        personalSettingsSchema.parse(settings),
      );
      this.#notify("role-settings-updated");
    });
  }

  getKnownTools(): Promise<KnownTools> {
    return this.#repo.getKnownTools();
  }

  /** Returns whether something changed. Skills and servers can arrive at the same time. */
  async changeKnownTools(
    change: (known: KnownTools) => KnownTools,
  ): Promise<boolean> {
    return this.runExclusive(async () => {
      const known = await this.#repo.getKnownTools();
      const next = change(known);
      if (JSON.stringify(next) === JSON.stringify(known)) return false;
      await this.#repo.saveKnownTools(next);
      return true;
    });
  }

  /** The built-in agents of the open or named initiative. */
  async listRoles(): Promise<RoleCatalog> {
    const { playbookId } = await this.#repo.getInitiative();
    return this.#registry.roles(playbookId);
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
      if (claimId) await this.#tasks.assertHeld(claimId);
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
            await this.#tasks.noteChanged(claimId, ids);
          }
          return result;
        },
        sendTask: (item) => this.#tasks.emitOnce(item),
        listTasks: () => this.#tasks.listTasks(),
        noteSaved: (origin, ids) => this.#tasks.noteSaved(origin, ids),
        noteAligned: (origin, aligned) =>
          this.#tasks.noteAligned(origin, aligned),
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
        this.#tasks.holdups(),
        this.#repo.getActiveAgents(),
        this.listExternalAgents(),
        this.#actionOwners(),
      ],
    );
    const entry = active[snapshot.initiative.id];
    return {
      ...snapshot,
      inbox: this.#openInInbox(snapshot),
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

  /** The inbox, where an entry only asks about the records that are still not settled. */
  #openInInbox({
    inbox,
    records,
    playbook,
  }: InitiativeSnapshot): InitiativeSnapshot["inbox"] {
    const bundle = this.#getActiveBundle(playbook.id);
    return inbox.map((entry) =>
      entry.awaits
        ? {
            ...entry,
            awaits: entry.awaits.filter((ref) => {
              const record = records[ref.collection]?.find(
                (r) => r.id === ref.id,
              );
              if (!record) return false;
              const support = awaitedRecordOf(bundle, ref.collection);
              return !support || !isAwaitedRecordSettled(support, record);
            }),
          }
        : entry,
    );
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
      await this.#tasks.refreshStored();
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

  /** Such as `retry-a-payment-twice` from the title of a decision. */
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
    // Later edits see the earlier ones, for example an answer and the decision it approves.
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
    await this.#tasks.refreshStored();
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

  async addComment(input: {
    readonly phase: PhaseId;
    readonly target: CommentTarget;
    readonly body: string;
    readonly author?: "human" | "agent";
    readonly status?: Comment["status"];
    readonly context?: CommentContext;
    readonly agent?: string;
    readonly replyTo?: string;
  }): Promise<Comment> {
    return this.#change(async () => {
      let target = input.target;
      const sel = target.textSelection;
      if (
        !input.replyTo &&
        !input.context?.selfDev &&
        target.kind === "text-selection" &&
        sel?.pageSlug &&
        sel.inSavedContent === true &&
        sel.savedAnchor === undefined
      ) {
        const page = await this.getPage(sel.pageSlug);
        if (page && anchorInSavedPage(page, sel)) {
          target = {
            ...target,
            textSelection: { ...sel, savedAnchor: true },
          };
        }
      }
      const comment: Comment = {
        id: makeId("cmt"),
        phase: input.phase,
        target,
        author: input.author ?? "human",
        body: input.body,
        status: input.status ?? "queued",
        ...(input.context
          ? { context: contextFor(input.target, input.context) }
          : {}),
        ...(input.agent ? { agent: input.agent } : {}),
        ...(input.replyTo ? { replyTo: input.replyTo } : {}),
        createdAt: timeAfter(await this.#repo.listComments()),
      };
      await this.#repo.saveComment(comment);
      this.#notify("comment-added");
      return comment;
    });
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

  /** Adds a comment to the thread of another one. It is about the same thing. */
  async replyToComment(
    id: string,
    input: { readonly body: string; readonly agent?: string },
  ): Promise<Comment> {
    return this.#change(async () => {
      const comments = await this.#repo.listComments();
      const comment = comments.find((c) => c.id === id);
      if (!comment) throw new Error(`Comment "${id}" not found`);
      const { phase, target, context } = comment;
      return this.addComment({
        ...input,
        phase,
        target,
        ...(context ? { context } : {}),
        replyTo: threadOf(comment),
      });
    });
  }

  async updateComment(
    id: string,
    patch: {
      readonly body?: string;
      readonly status?: Comment["status"];
      readonly resolutionNote?: string;
    },
  ): Promise<Comment> {
    return this.#changeSource(async () => {
      const prev = (await this.#repo.listComments()).find((c) => c.id === id);
      if (!prev) throw new Error(`Comment "${id}" not found`);
      const now = nowIso();
      const { unfinished, ...rest } = prev;
      const updated: Comment = {
        ...rest,
        ...(unfinished && patch.status === undefined ? { unfinished } : {}),
        ...(patch.body !== undefined ? { body: patch.body } : {}),
        ...(patch.status !== undefined ? { status: patch.status } : {}),
        ...(patch.resolutionNote !== undefined
          ? { resolutionNote: patch.resolutionNote }
          : {}),
        updatedAt: now,
        ...(patch.status === "resolved" ? { resolvedAt: now } : {}),
      };
      await this.#repo.saveComment(updated);
      this.#notify("comment-updated");
      return updated;
    });
  }

  async deleteComment(id: string): Promise<void> {
    return this.#changeSource(async () => {
      await this.#repo.deleteComment(id);
      this.#notify("comment-updated");
    });
  }

  async sendQueuedComments(
    target: SignalTarget = "workspace",
  ): Promise<Signal | null> {
    return this.#change(async () => {
      const comments = await this.#repo.listComments();
      const queued = comments.filter(
        (c) =>
          c.status === "queued" &&
          Boolean(c.context?.selfDev) === (target === "self-dev"),
      );
      if (queued.length === 0) return null;

      const signal = await this.emitSignal({
        signalTarget: target,
        tasks: queued.map((c) => ({
          action: target === "self-dev" ? "self-dev-edit" : "comment",
          phase: c.phase,
          target: c.target,
          message: c.body,
          ...(c.agent ? { chosenAgent: c.agent } : {}),
          ...threadFor(comments, c),
          origin: { kind: "comment", id: c.id },
          ...(c.context ? { metadata: { context: c.context } } : {}),
        })),
      });

      for (const c of queued) {
        await this.#repo.saveComment({
          ...c,
          status: "sent",
          signalId: signal.id,
        });
      }
      this.#notify("comment-updated");
      return signal;
    });
  }

  // --- Signals & Inbox (Core Primitive) ---

  async emitSignal(input: {
    readonly signalTarget?: SignalTarget;
    readonly tasks: readonly NewTask[];
  }): Promise<Signal> {
    return this.#change(() => this.#tasks.emit(input));
  }

  /** True if a task continues once an agent receives this record, such as an awaited record with a reply. */
  async isAwaited(collection: string, id: string): Promise<boolean> {
    return this.#tasks.isAwaited({ collection, id });
  }

  /** Ids of the origins of this kind that an agent has, or can still pick up. */
  async listUnfinishedOrigins(kind: string): Promise<readonly string[]> {
    return this.#tasks.unfinishedOrigins(kind);
  }

  /** The series that an origin still belongs to, because its last task was not done. */
  async findOpenSeries(origin: TaskOrigin): Promise<string | undefined> {
    return this.#tasks.openSeries(origin);
  }

  /**
   * Claims everything an agent can do now in the next signal: tasks that are ready, and tasks
   * whose claim expired because the agent holding them went away.
   */
  async claimNextSignal(
    target?: SignalTarget,
    claimForMs: number = DEFAULT_CLAIM_MS,
    onSkipped?: (initiativeId: string) => void,
    /** Who asks. Without it, it is an agent that can do everything and has no name. */
    by?: Claimant,
    /** Only these tasks, for an instance that waits for an answer. */
    only?: readonly string[],
  ): Promise<
    | (ClaimedWork & {
        readonly contextBundle?: SignalContextBundle;
        /** Work in other signals that waited for the same answer. */
        readonly together: readonly ClaimedWork[];
      })
    | null
  > {
    const claimed = await this.#tasks.claimNext(
      target,
      claimForMs,
      onSkipped,
      by,
      only,
    );
    if (!claimed) return null;
    const work = await this.#tasks.prepare(claimed.work);
    const { together } = claimed;
    const contextBundle = await this.inInitiative(
      work.signal.initiativeId,
      () => this.#buildWarmSignalContext(work.tasks[0]),
    );
    const playbookOf = await this.#actionOwners();
    const named = (each: ClaimedWork): ClaimedWork => ({
      ...each,
      tasks: each.tasks.map(playbookOf),
    });
    return {
      ...named(work),
      together: together.map(named),
      ...(contextBundle ? { contextBundle } : {}),
    };
  }

  async #buildWarmSignalContext(
    first: NewTask | undefined,
  ): Promise<SignalContextBundle | undefined> {
    if (!first) return undefined;
    const slug =
      first.target?.textSelection?.pageSlug ??
      (first.target?.kind === "page" ? first.target.id : undefined);
    if (!slug) return undefined;
    const snap = await this.#repo.getSnapshot();
    const page = snap.pages.find((p) => p.slug === slug);
    if (!page) return undefined;
    const driftNode = snap.drift.nodes.find(
      (n) => n.id === pageArtifactId(page.slug),
    );
    return {
      targetSlug: page.slug,
      targetTitle: page.title,
      targetSummary: page.summary,
      targetHeadings: extractPageHeadings(page.body),
      directUpstreams: driftNode?.directUpstreams ?? [],
      directDownstreams: driftNode?.directDownstreams ?? [],
    };
  }

  /** Extends a claim so long-running work is not offered to another listener. */
  async renewSignalClaim(
    id: string,
    claimId: string,
    claimForMs: number = DEFAULT_CLAIM_MS,
  ): Promise<Signal> {
    return this.#tasks.renew(id, claimId, claimForMs);
  }

  /** Returns claimed work to the queue and invalidates the previous claim. */
  async releaseSignal(id: string, claimId?: string): Promise<Signal> {
    return this.#tasks.release(id, claimId);
  }

  async cancelSignal(id: string, taskId?: string): Promise<Signal> {
    return this.#tasks.cancel(id, taskId);
  }

  /**
   * Saves which built-in agents run for an initiative. This has to be repeated before `ttlMs` is
   * over. Null means that they stopped.
   */
  async setActiveAgents(
    localName: string,
    active: Omit<ActiveAgents, "expiresAt"> | null,
    ttlMs: number = ACTIVE_AGENTS_TTL_MS,
  ): Promise<void> {
    await this.runExclusive(async () => {
      const before = await this.#repo.getActiveAgentsOf(localName);
      const expiresAt = new Date(Date.now() + ttlMs).toISOString();
      await this.#repo.saveActiveAgents(
        localName,
        active && { ...active, expiresAt },
      );
      const same =
        before &&
        active &&
        Date.parse(before.expiresAt) > Date.now() &&
        Bun.deepEquals(
          [before.roles, before.instances],
          [active.roles, active.instances],
        );
      if (!same && (before || active)) this.#notify("signal-updated");
    });
  }

  /** Takes the project files for a claim, or gives them back. Returns why it has to wait. */
  async setProjectPlace(
    claimId: string,
    take: boolean,
  ): Promise<string | null> {
    return this.#tasks.setProjectPlace(claimId, take);
  }

  /** See `SignalTasks.takeProjectFiles`. */
  async takeProjectFiles(
    claimId: string,
  ): Promise<{ readonly wait?: string; readonly note?: string }> {
    return this.#tasks.takeProjectFiles(claimId);
  }

  /** Starts a task for what the user typed to an instance, which has it from the start. */
  async startMessage(
    message: string,
    claimForMs: number,
    by: Pick<InstanceClaimant, "agent" | "instance">,
  ): Promise<ClaimedWork> {
    await this.#assertWritable();
    return this.#tasks.startMessage(message, claimForMs, by);
  }

  /** Call this when an instance has stopped working on tasks that no longer run. */
  async freePlaces(taskIds: readonly string[]): Promise<void> {
    await this.#tasks.freePlaces(taskIds);
  }

  /** See `SignalTasks.forgetInstances`. */
  async forgetInstances(initiativeId: string): Promise<void> {
    await this.#tasks.forgetInstances(initiativeId);
  }

  /** Tasks of this initiative that wait for a built-in agent. */
  listWaitingForAgents(): Promise<readonly WaitingTask[]> {
    return this.#tasks.waitingForAgents();
  }

  /** The agents that the user runs in any initiative, with those that are not there now. */
  listExternalAgents(): Promise<readonly ExternalAgentState[]> {
    return this.readTogether(() => this.#externalAgents());
  }

  async #externalAgents(): Promise<readonly ExternalAgentState[]> {
    const agents = await this.#repo.getExternalAgents();
    if (agents.length === 0) return [];
    const signals = await this.#repo.listSignals();
    return agents.map((agent) => {
      const { listeningUntil: _until, before: _before, ...rest } = agent;
      return { ...rest, status: externalAgentStatus(agent, signals) };
    });
  }

  /**
   * A listener says who it is. It repeats this before `ttlMs` is over. Returns the agent with what
   * the user changed.
   */
  async announceExternalAgent(
    agent: Omit<ExternalAgent, "listeningUntil" | "before">,
    ttlMs: number = LISTENING_TTL_MS,
  ): Promise<ExternalAgent> {
    const { id, initiativeId, roles } = agent;
    if (!EXTERNAL_AGENT_ID.test(id)) {
      throw new Error(
        `Invalid agent "${id}": use lowercase letters, digits, dots, and dashes, such as claude-code.`,
      );
    }
    const catalogs = this.#registry
      .list()
      .map((b) => this.#registry.roles(b.manifest.id));
    if (catalogs.some((c) => c.roles.some((r) => r.id === id))) {
      throw new Error(
        `"${id}" is a role in Atelier. Use another name for the external agent.`,
      );
    }
    this.#checkRoles(roles);
    return this.runExclusive(async () => {
      if (!(await this.#repo.findInitiative(initiativeId))) {
        throw new InitiativeNotFoundError(initiativeId);
      }
      const agents = await this.#repo.getExternalAgents();
      const isSame = (a: ExternalAgent) =>
        a.id === id && a.initiativeId === initiativeId;
      const listeningUntil = new Date(Date.now() + ttlMs).toISOString();
      const saved = agents.find(isSame);
      const keepsChange =
        saved?.before !== undefined &&
        [saved.before, saved].some((p) => isSameProfile(p, agent));
      const { name: _name, roles: _roles, ...rest } = agent;
      const profile = keepsChange ? saved : agent;
      const next: ExternalAgent = {
        ...rest,
        name: profile.name,
        ...(profile.roles ? { roles: profile.roles } : {}),
        ...(keepsChange && saved.before ? { before: saved.before } : {}),
        listeningUntil,
      };
      await this.#repo.saveExternalAgents(
        agents.some(isSame)
          ? agents.map((a) => (isSame(a) ? next : a))
          : [...agents, next],
      );
      return next;
    });
  }

  /**
   * Changes the name and the roles of an agent in this initiative. Its id stays, so threads
   * and tasks that wait for it still find it.
   */
  async changeExternalAgent(
    id: string,
    profile: ExternalAgentProfile,
  ): Promise<void> {
    const name = profile.name.trim();
    if (!name) throw new Error("The agent needs a name.");
    this.#checkRoles(profile.roles);
    await this.runExclusive(async () => {
      const { id: initiativeId } = await this.#repo.getInitiative();
      const agents = await this.#repo.getExternalAgents();
      const here = agents.filter((a) => a.initiativeId === initiativeId);
      const agent = here.find((a) => a.id === id);
      if (!agent) throw new Error(`There is no external agent "${id}".`);
      const others = [
        ...(await this.listRoles()).roles,
        ...here.filter((a) => a !== agent),
      ];
      if (others.some((a) => a.name.toLowerCase() === name.toLowerCase())) {
        throw new Error(`Another agent is called ${name} already.`);
      }
      const { roles: _roles, ...rest } = agent;
      const next: ExternalAgent = {
        ...rest,
        name,
        ...(profile.roles?.length ? { roles: profile.roles } : {}),
        before: agent.before ?? {
          name: agent.name,
          ...(agent.roles ? { roles: agent.roles } : {}),
        },
      };
      await this.#repo.saveExternalAgents(
        agents.map((a) => (a === agent ? next : a)),
      );
      this.#notify("signal-updated");
    });
  }

  #checkRoles(roles: readonly string[] | undefined): void {
    const known = new Set(
      this.#registry
        .list()
        .flatMap((b) =>
          this.#registry.roles(b.manifest.id).roles.map((r) => r.id),
        ),
    );
    const unknown = roles?.find((r) => !known.has(r));
    if (unknown) {
      throw new Error(
        `Unknown role "${unknown}". Known: ${[...known].sort().join(", ")}.`,
      );
    }
  }

  /** Takes an agent that is not there from the list. It comes back when it listens again. */
  async forgetExternalAgent(id: string): Promise<void> {
    await this.runExclusive(async () => {
      const initiativeId = await this.#repo.currentInitiativeId();
      const isSame = (a: Pick<ExternalAgent, "id" | "initiativeId">) =>
        a.id === id && a.initiativeId === initiativeId;
      const agent = (await this.listExternalAgents()).find(isSame);
      if (!agent) throw new Error(`There is no external agent "${id}".`);
      if (agent.status !== "away") {
        throw new Error(
          `${agent.name} is still there. Stop its listener first.`,
        );
      }
      const agents = await this.#repo.getExternalAgents();
      await this.#repo.saveExternalAgents(agents.filter((a) => !isSame(a)));
      this.#notify("signal-updated");
    });
  }

  /**
   * Says that the external agent of a claim is still there, so that it can finish its work and
   * listen again without looking gone in between.
   */
  async stayForNext(claimId: string): Promise<ExternalAgent | undefined> {
    const signals = await this.#repo.listSignals();
    const agents = await this.#repo.getExternalAgents();
    const agent = agents.find((a) =>
      signals.some(
        (s) =>
          s.initiativeId === a.initiativeId &&
          s.tasks.some(
            (t) => t.claimId === claimId && !t.instance && t.agent === a.id,
          ),
      ),
    );
    if (!agent) return undefined;
    const { listeningUntil: _until, before: _before, ...rest } = agent;
    await this.announceExternalAgent(rest);
    return agent;
  }

  getActiveAgents(): Promise<Readonly<Record<string, ActiveAgents>>> {
    return this.#repo.getActiveAgents();
  }

  /** Those of an initiative that can be on another branch now. */
  getActiveAgentsOf(localName: string): Promise<ActiveAgents | null> {
    return this.#repo.getActiveAgentsOf(localName);
  }

  // --- What the controllers saved in the password store ---

  /** The names of its keys and logins. The values are only in the password store. */
  listSavedKeys(localName: string): Promise<readonly string[]> {
    return this.#repo.listSavedKeys(localName);
  }

  changeSavedKeys(
    localName: string,
    change: {
      readonly add?: readonly string[];
      readonly remove?: readonly string[];
    },
  ): Promise<void> {
    return this.runExclusive(async () => {
      const before = await this.#repo.listSavedKeys(localName);
      const kept = before.filter((n) => !change.remove?.includes(n));
      await this.#repo.saveSavedKeys(localName, [
        ...new Set([...kept, ...(change.add ?? [])]),
      ]);
    });
  }

  /** The keys and logins of deleted initiatives, which a controller has to remove. */
  listKeysOfDeleted(): Promise<Readonly<Record<string, readonly string[]>>> {
    return this.#repo.listKeysOfDeleted();
  }

  forgetKeysOfDeleted(
    localName: string,
    names: readonly string[],
  ): Promise<void> {
    return this.runExclusive(() =>
      this.#repo.forgetKeysOfDeleted(localName, names),
    );
  }

  /** What became of tasks that an agent holds. The user can withdraw them at any time. */
  async checkTasks(
    claimId: string,
    taskIds: readonly string[],
  ): Promise<readonly HeldTask[]> {
    await this.#tasks.refreshStored();
    return this.#tasks.held(claimId, taskIds);
  }

  /** Finishes one or more claimed tasks with the same result. */
  async finishTasks(input: FinishInput): Promise<FinishOutcome> {
    return this.#tasks.finish(input);
  }

  /**
   * Saves what an agent asks the user, and lets the tasks wait for the reply. With `id`, they wait
   * for a record that somebody asked already. `answer` is set if there is one already, and then
   * the tasks go on. With `more`, they wait until all of them have a reply.
   */
  async ask(input: {
    readonly claimId: string;
    readonly taskIds: readonly string[];
    readonly claimForMs?: number;
    readonly userRequest?: UserRequest;
    readonly request?: UserRequest;
    readonly more?: readonly UserRequest[];
    readonly id?: string;
    readonly pages: readonly string[];
  }): Promise<{
    readonly id: string;
    readonly collection: string;
    readonly userRequest: UserRequest;
    readonly request: UserRequest;
    readonly more?: readonly {
      readonly id: string;
      readonly userRequest: UserRequest;
      readonly request: UserRequest;
    }[];
    readonly answer?: string;
  }> {
    const { claimId, taskIds, claimForMs, more = [], pages } = input;
    const userRequest = input.userRequest ?? input.request;
    const support = await this.#userRequests();
    const { collection } = support;
    const lost = (await this.checkTasks(claimId, taskIds)).find((t) => !t.held);
    if (lost) throw new Error(lost.reason ?? `You do not have "${lost.id}".`);
    for (const slug of pages) {
      if (!(await this.getPage(slug))) {
        throw new Error(`There is no page "${slug}".`);
      }
    }
    const id = input.id ?? makeId("q");
    if (userRequest) {
      await this.upsertRecord(collection, support.create(userRequest), id);
    }
    const others: {
      id: string;
      userRequest: UserRequest;
      request: UserRequest;
    }[] = [];
    for (const other of more) {
      const otherId = makeId("q");
      await this.upsertRecord(collection, support.create(other), otherId);
      others.push({ id: otherId, userRequest: other, request: other });
    }
    const { answer, answers } = await this.finishTasks({
      claimId,
      taskIds,
      result: "waiting",
      ...waitingFor(
        [id, ...others.map((o) => o.id)].map((i) => ({ collection, id: i })),
      ),
      waitingPages: pages,
      ...(claimForMs ? { claimForMs } : {}),
    });
    const record = await this.getRecord(collection, id);
    if (!record) throw new Error(`There is no record "${collection}/${id}".`);
    const savedRequest = support.read(record);
    return {
      id,
      collection,
      userRequest: savedRequest,
      request: savedRequest,
      ...(others.length > 0 ? { more: others } : {}),
      ...(answer
        ? { answer: await this.readAnswers(answers ?? [answer]) }
        : {}),
    };
  }

  /** Saves what the user replied. Whoever waits for the record can go on. */
  async reply(collection: string, id: string, reply: UserReply): Promise<void>;
  async reply(id: string, reply: UserReply): Promise<void>;
  async reply(
    collectionOrId: string,
    idOrReply: string | UserReply,
    maybeReply?: UserReply,
  ): Promise<void> {
    const [collection, id, reply] =
      typeof idOrReply === "string"
        ? [collectionOrId, idOrReply, maybeReply as UserReply]
        : [(await this.#userRequests()).collection, collectionOrId, idOrReply];
    const support = await this.#supportOf(collection);
    await this.runExclusive(async () => {
      const record = await this.getRecord(collection, id);
      if (!record) throw new Error(`There is no record "${collection}/${id}".`);
      if (isAwaitedRecordSettled(support, record)) {
        throw new Error("This record has a reply already.");
      }
      if (reply.selected.length === 0 && !reply.text.trim()) {
        throw new Error("The reply is empty.");
      }
      await this.upsertRecord(collection, support.reply(record, reply), id);
    });
  }

  /** Another name for `reply`, for callers that say answer. */
  async answer(collection: string, id: string, reply: UserReply): Promise<void>;
  async answer(id: string, reply: UserReply): Promise<void>;
  async answer(
    collectionOrId: string,
    idOrReply: string | UserReply,
    maybeReply?: UserReply,
  ): Promise<void> {
    if (typeof idOrReply === "string") {
      await this.reply(collectionOrId, idOrReply, maybeReply as UserReply);
    } else {
      await this.reply(collectionOrId, idOrReply);
    }
  }

  /** The ids of the tasks of all initiatives that are not finished, failed, or withdrawn. */
  async listUnfinishedTasks(): Promise<ReadonlySet<string>> {
    const signals = await this.#repo.listSignals();
    return new Set(
      signals.flatMap((s) =>
        s.tasks.filter((t) => !isTaskFinal(t)).map((t) => t.id),
      ),
    );
  }

  /** See `SignalTasks.whyGone`. */
  async whyGone(taskIds: readonly string[]): Promise<string | null> {
    return this.#tasks.whyGone(taskIds);
  }

  /** The replies in the words of the user. */
  async readAnswers(records: readonly CollectionRecord[]): Promise<string> {
    const [first, ...others] = records;
    if (first && others.length === 0) {
      return (await this.#supportOf(first.collection)).replyText(first);
    }
    const lines: string[] = [];
    for (const record of records) {
      const support = await this.#supportOf(record.collection);
      lines.push(
        `- ${support.read(record).title}: ${support.replyText(record)}`,
      );
    }
    return lines.join("\n");
  }

  /** Another name for `readAnswers`, for callers that say replies. */
  readReplies(records: readonly CollectionRecord[]): Promise<string> {
    return this.readAnswers(records);
  }

  async #supportOf(
    collection: string,
  ): Promise<
    AwaitedRecordSupport & UserRequestSupport & { readonly collection: string }
  > {
    const { playbook } = await this.getSnapshot();
    const all = awaitedRecordOf(this.#getActiveBundle(playbook.id), collection);
    const support = userRequestSupportOf(all);
    if (all && support) {
      return { ...all, collection: all.collection ?? collection, ...support };
    }
    throw new Error(
      `The Playbook of this initiative does not say what a reply to "${collection}" saves. Finish the task as skipped, and say what you need to know.`,
    );
  }

  async #userRequests(
    collection?: string,
  ): Promise<UserRequestSupport & { readonly collection: string }> {
    if (collection) return this.#supportOf(collection);
    const { playbook } = await this.getSnapshot();
    const bundle = this.#getActiveBundle(playbook.id);
    for (const all of awaitedRecordSupports(bundle)) {
      const support = userRequestSupportOf(all);
      if (support)
        return { ...all, collection: all.collection ?? "", ...support };
    }
    throw new Error(
      "The Playbook of this initiative has no awaited record that an agent can ask about, so nothing can wait for one. Finish the task as skipped, and say what you need to know.",
    );
  }

  /** What others did or do, for the origins that agents can read about. */
  listOriginOverview(): Promise<readonly OriginOverview[]> {
    return this.readTogether(() => this.#tasks.overview());
  }

  /** The changes of an origin, or of one file, page, or record. Null if they are not here. */
  async readOriginChanges(
    origin: OriginOverview,
    only?: string,
  ): Promise<string | null> {
    const taskId = origin.result?.taskId;
    return (taskId && (await this.#changes?.read(taskId, only))) ?? null;
  }

  /** Finishes all remaining work of a signal. Omitting `claimId` skips the ownership check. */
  async finishSignal(
    id: string,
    summary: string,
    claimId?: string,
  ): Promise<Signal> {
    return this.#tasks.finishSignal(id, summary, claimId);
  }

  /** Offers failed or skipped tasks to an agent again. */
  async sendTasksAgain(
    signalId: string,
    taskIds?: readonly string[],
    agent?: string,
  ): Promise<Signal> {
    return this.#tasks.sendAgain(signalId, taskIds, agent);
  }

  /** Gives a task that nobody started yet to another agent. An empty `agent` means Auto. */
  async chooseTaskAgent(
    signalId: string,
    taskId: string,
    agent: string,
  ): Promise<Signal> {
    return this.#tasks.chooseTaskAgent(signalId, taskId, agent);
  }

  async sendCommentAgain(commentId: string, agent?: string): Promise<Signal> {
    return this.#change(() => this.#tasks.sendCommentAgain(commentId, agent));
  }

  async markInboxRead(id?: string): Promise<void> {
    return this.runExclusive(async () => {
      const inbox = (await this.#repo.listInbox()).map((e) =>
        !id || e.id === id ? { ...e, read: true } : e,
      );
      await this.#repo.saveInbox(inbox);
      this.#notify("workspace-updated");
    });
  }

  async deleteInboxItem(id: string): Promise<void> {
    return this.runExclusive(async () => {
      const inbox = (await this.#repo.listInbox()).filter((e) => e.id !== id);
      await this.#repo.saveInbox(inbox);
      this.#notify("workspace-updated");
    });
  }

  async clearInbox(): Promise<void> {
    return this.runExclusive(async () => {
      await this.#repo.saveInbox([]);
      this.#notify("workspace-updated");
    });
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
        ...(snap.impact.summary ? { impactSummary: snap.impact.summary } : {}),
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

  // --- Atelier Impact ---

  async saveImpact(input: {
    readonly summary: string;
    readonly outcome?: ImpactOutcome | null;
    readonly recordedMeasures: readonly RecordedMeasure[];
  }): Promise<StoredImpact> {
    return this.#change(async () => {
      const impact: StoredImpact = {
        summary: input.summary,
        ...(input.outcome ? { outcome: input.outcome } : {}),
        recordedMeasures: input.recordedMeasures,
        updatedAt: nowIso(),
      };
      await this.#repo.saveImpact(impact);
      this.#notify("workspace-updated");
      return impact;
    });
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
        impact: snap.impact,
      },
    });
    const index = new AtelierSearchIndex(records);
    return {
      hits: index.search(query, filter),
      groups: index.searchGrouped(query, filter),
    };
  }
}
