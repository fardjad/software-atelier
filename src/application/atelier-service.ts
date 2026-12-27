import { AsyncLocalStorage } from "node:async_hooks";
import {
  type ActiveAgents,
  type AgentCatalog,
  type AgentSettings,
  type ArchivedIteration,
  type ArchivedIterationPage,
  type ArchivedPhaseSnapshot,
  type ArtifactId,
  type AskedQuestion,
  AtelierSearchIndex,
  alignArtifactsWith,
  applyMarkdownPatches,
  assertRevision,
  buildSearchRecords,
  type ChangeOrigin,
  type ChangeSet,
  type ChangeSetResult,
  type CollectionRecord,
  type CollectionSpec,
  type Comment,
  type CommentContext,
  type CommentTarget,
  compareVersions,
  computePageRevision,
  computeRecordRevision,
  DEFAULT_CLAIM_LEASE_MS,
  type DependencyEvaluationInput,
  type DocsExplorerReport,
  type DocumentTemplate,
  type DocumentType,
  type EffectiveSettings,
  EXTERNAL_AGENT_ID,
  type ExternalAgent,
  type ExternalAgentProfile,
  type ExternalAgentState,
  effectiveSettings,
  evaluateWorkspaceValidation,
  externalAgentStatus,
  extractMermaidBlocks,
  extractPageHeadings,
  type ImpactReportDocument,
  type ImpactVerdict,
  type InitiativeSummary,
  isSignalClaimExpired,
  type LogicalMigrationContext,
  type MarkdownPatchHunk,
  type MigrationPlan,
  missingPlaybook,
  normalizeEnabledPhases,
  type Operation,
  type OperationConflict,
  type OperationResult,
  type PageDocument,
  type PersonalSettings,
  type PhaseId,
  type Playbook,
  type PlaybookBundle,
  pageArtifactId,
  planWorkspaceMigration,
  type QuestionSupport,
  type RecordedImpactMeasure,
  recordArtifactBaseline,
  recordArtifactId,
  recordSavedArtifacts,
  resolveDocumentTemplate,
  type SearchHit,
  type SearchResultGroup,
  type SearchScopeFilter,
  type Signal,
  type SignalItem,
  type SignalMode,
  type SignalTarget,
  type SourceOverview,
  selectRelevantCollectionRecords,
  type TaskSource,
  threadOf,
  toArchivedIterationPage,
  type UserMessage,
  type WorkspaceConfig,
  type WorkspaceValidationReport,
  waitingFor,
} from "../model/index.ts";
import {
  agentSettingsSchema,
  personalSettingsSchema,
} from "./agent-settings.ts";
import type { KnownTools } from "./agent-tools.ts";
import { threadFor } from "./conversation.ts";
import { parseChangeSet } from "./operations/apply-change-set.ts";
import { PlaybookRegistry } from "./playbook-registry.ts";
import type { ChangeTracker } from "./ports/change-tracker.ts";
import type { DiagramSyntaxValidator } from "./ports/diagram-validator.ts";
import type { EventBus } from "./ports/event-bus.ts";
import type {
  WorkspaceRepository,
  WorkspaceSnapshot,
} from "./ports/workspace-repository.ts";
import {
  type ClaimedWork,
  type FinishInput,
  type FinishOutcome,
  type HeldTask,
  SignalTasks,
  type WaitingTask,
} from "./signal-tasks.ts";
import type { Claimant, InstanceClaimant } from "./task-routing.ts";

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
    readonly playbookVersion?: string;
    readonly enabledPhases: readonly PhaseId[];
  };
  readonly pages: readonly {
    readonly slug: string;
    readonly phase: PhaseId;
    readonly docType: DocumentType;
    readonly title: string;
    readonly summary: string;
    readonly state: string;
  }[];
  readonly collections: Readonly<Record<string, number>>;
  readonly drift: {
    readonly driftedCount: number;
    readonly freshCount: number;
  };
  readonly archivedIterations: number;
}

export interface SignalContextBundle {
  readonly targetSlug?: string;
  readonly targetTitle?: string;
  readonly targetSummary?: string;
  readonly targetHeadings?: readonly string[];
  readonly directUpstreams?: readonly string[];
  readonly directDownstreams?: readonly string[];
}

export interface AutoMigrationResult {
  readonly ran: boolean;
  readonly fromVersion: string;
  readonly toVersion: string;
  readonly appliedDeterministic: readonly string[];
  readonly emittedMigrateSignalId?: string;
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
  readonly docType?: DocumentType;
  readonly order?: number;
  readonly parentSlug?: string | null;
  readonly dependsOn?: readonly string[];
  readonly title: string;
  readonly summary: string;
  readonly guidance?: string;
  readonly body: string;
}

/** Fills in everything the caller left out. */
function preparePage(
  input: PageInput,
  existing: PageDocument | undefined,
): PageDocument {
  const nextParent =
    input.parentSlug === null
      ? undefined
      : (input.parentSlug ?? existing?.parentSlug);
  const nextDeps =
    input.dependsOn !== undefined ? input.dependsOn : existing?.dependsOn;

  return {
    slug: input.slug,
    phase: input.phase,
    docType: input.docType ?? existing?.docType ?? "note",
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
  [...(a.capabilities ?? [])].sort().join() ===
    [...(b.capabilities ?? [])].sort().join();

/** A listener that says nothing for this long is gone. */
export const LISTENING_TTL_MS = 30_000;

/** Now, or right after the last comment, because the time decides their order. */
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
  readonly #repo: WorkspaceRepository;
  readonly #events: EventBus;
  readonly #diagramValidator: DiagramSyntaxValidator | undefined;
  readonly #registry: PlaybookRegistry;
  readonly #autoMigratedInitiatives = new Set<string>();
  readonly #origin: ChangeOrigin;
  readonly #tasks: SignalTasks;
  readonly #changes: ChangeTracker | undefined;
  readonly #initiativeNamed = new AsyncLocalStorage<boolean>();
  readonly #byAgent = new AsyncLocalStorage<readonly UserMessage[]>();

  constructor(
    repo: WorkspaceRepository,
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
      agents: () => this.listAgents(),
      currentPlaybook: async () => {
        const { playbookId } = await this.#repo.getConfig();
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
    await this.ensureInitialized();
    const { playbookId, title } = await this.#repo.getConfig();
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
        s.status === "acknowledged" &&
        !isSignalClaimExpired(s, now) &&
        s.initiativeId !== undefined &&
        s.initiativeId !== openId,
    );
    if (!held) return;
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

  /** The operations an agent can run in this initiative. */
  async listOperations(): Promise<readonly Operation[]> {
    await this.ensureInitialized();
    const { playbookId } = await this.#repo.getConfig();
    return this.#registry.operations(playbookId);
  }

  /** The settings of every agent, with your own choices and where each value comes from. */
  async listAgentSettings(): Promise<
    Readonly<Record<string, EffectiveSettings>>
  > {
    const { agents } = await this.listAgents();
    const [shared, personal] = await Promise.all([
      this.#repo.getSharedAgentSettings(),
      this.#repo.getPersonalAgentSettings(),
    ]);
    return Object.fromEntries(
      agents.map((agent) => [
        agent.id,
        effectiveSettings(agent, shared[agent.id], personal[agent.id]),
      ]),
    );
  }

  /** Changes what everyone gets for some agents, or nothing if `change` throws for one. */
  async changeSharedSettings(
    agentIds: readonly string[],
    change: (settings: AgentSettings) => Partial<AgentSettings>,
  ): Promise<Readonly<Record<string, EffectiveSettings>>> {
    return this.#change(async () => {
      const all = await this.listAgentSettings();
      const next = agentIds.map((id) => {
        const own = all[id];
        if (!own) throw new Error(`There is no agent "${id}".`);
        const merged = agentSettingsSchema.parse({
          ...own.shared,
          ...change(own.shared),
        });
        if (merged.min > merged.max) {
          throw new Error("The minimum of instances is above the maximum.");
        }
        // Values that nobody changed stay unset, so a later version can change their default.
        const changed = Object.entries(merged).filter(
          ([key, value]) =>
            !Bun.deepEquals(value, own.shared[key as keyof AgentSettings]),
        );
        return { id, changed: Object.fromEntries(changed) };
      });
      const saved = await this.#repo.getSharedAgentSettings();
      for (const { id, changed } of next) {
        if (Object.keys(changed).length === 0) continue;
        await this.#repo.saveSharedAgentSettings(id, {
          ...saved[id],
          ...changed,
        });
      }
      this.#notify("agent-settings-updated");
      return this.listAgentSettings();
    });
  }

  /** Saves your own model and thinking level. A value that is missing means the shared one. */
  async savePersonalSettings(
    agentId: string,
    settings: PersonalSettings,
  ): Promise<void> {
    await this.#change(async () => {
      if (!(await this.listAgentSettings())[agentId]) {
        throw new Error(`There is no agent "${agentId}".`);
      }
      await this.#repo.savePersonalAgentSettings(
        agentId,
        personalSettingsSchema.parse(settings),
      );
      this.#notify("agent-settings-updated");
    });
  }

  getKnownTools(): Promise<KnownTools> {
    return this.#repo.getKnownTools();
  }

  async saveKnownTools(known: KnownTools): Promise<void> {
    await this.runExclusive(() => this.#repo.saveKnownTools(known));
  }

  /** The built-in agents of the open or named initiative. */
  async listAgents(): Promise<AgentCatalog> {
    await this.ensureInitialized();
    const { playbookId } = await this.#repo.getConfig();
    return this.#registry.agents(playbookId);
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
            config: snap.config,
            pages: snap.pages,
            records: snap.records,
            drift: snap.drift,
            validation: snap.validation,
            iterations: snap.iterations,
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
        align: async (alignments) => {
          const snap = await this.getSnapshot();
          await this.#repo.saveDependencyBaseline(
            alignArtifactsWith(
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

  #notify(reason: string): void {
    this.#events.publish({
      type: "workspace-updated",
      at: nowIso(),
      reason,
    });
  }

  #getActiveBundle(playbookId: string): PlaybookBundle | undefined {
    return this.#registry.get(playbookId) ?? this.#registry.defaultBundle();
  }

  #getCollectionSpec(
    playbookId: string,
    collection: string,
  ): CollectionSpec | undefined {
    return this.#getActiveBundle(playbookId)?.collections.find(
      (c) => c.id === collection,
    );
  }

  #dependencyInput(snap: WorkspaceSnapshot): DependencyEvaluationInput {
    const bundle = this.#getActiveBundle(snap.playbook.id);
    return {
      pages: snap.pages,
      records: snap.records,
      collections: bundle?.collections ?? [],
      templates: snap.templates,
      playbook: snap.playbook,
      ...(bundle?.alignment ? { alignmentPolicy: bundle.alignment } : {}),
    };
  }

  /** Call this after saving, with the snapshot from before the save. */
  async #recordSaved(
    before: WorkspaceSnapshot,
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

  async ensureInitialized(
    title?: string,
    goal?: string,
    playbookId?: string,
  ): Promise<WorkspaceConfig> {
    const defaultPbId =
      playbookId ?? this.#registry.defaultBundle()?.manifest.id;
    const cfg = await this.#repo.ensureInitialized(title, goal, defaultPbId);
    await this.#maybeAutoMigrateOnOpen(cfg);
    return this.#repo.getConfig();
  }

  /**
   * Automatic seamless Playbook migration on workspace open (`playbooks-own-their-migrations`):
   * - Detects `config.playbookVersion < bundle.manifest.version`
   * - Runs deterministic logical migrations via storage-agnostic `LogicalMigrationContext`
   * - Emits a `migrate` signal immediately if any `llm-assisted` step applies
   */
  async #maybeAutoMigrateOnOpen(
    cfg: WorkspaceConfig,
  ): Promise<AutoMigrationResult | null> {
    const bundle = this.#registry.get(cfg.playbookId);
    if (!bundle) return null;
    if (this.#autoMigratedInitiatives.has(cfg.id)) return null;
    if (compareVersions(cfg.playbookVersion, bundle.manifest.version) >= 0) {
      this.#autoMigratedInitiatives.add(cfg.id);
      return null;
    }
    this.#autoMigratedInitiatives.add(cfg.id);
    return this.runPlaybookMigration({
      applyDeterministic: true,
      emitSignal: true,
    });
  }

  async getSnapshot(): Promise<WorkspaceSnapshot> {
    await this.ensureInitialized();
    const [snapshot, taskHoldups, active, external] = await Promise.all([
      this.#repo.getSnapshot(),
      this.#tasks.holdups(),
      this.#repo.getActiveAgents(),
      this.listExternalAgents(),
    ]);
    const entry = active[snapshot.activeInitiativeId];
    return {
      ...snapshot,
      agents: {
        catalog: this.#registry.agents(snapshot.playbook.id),
        running:
          entry && Date.parse(entry.expiresAt) > Date.now()
            ? entry.agents.map((a) => a.id)
            : [],
        external: external.filter(
          (a) => a.initiativeId === snapshot.activeInitiativeId,
        ),
      },
      ...(Object.keys(taskHoldups).length > 0 ? { taskHoldups } : {}),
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
        id: snap.config.id,
        title: snap.config.title,
        goal: snap.config.goal,
        playbookId: snap.config.playbookId,
        ...(snap.config.playbookVersion
          ? { playbookVersion: snap.config.playbookVersion }
          : {}),
        enabledPhases: snap.config.enabledPhases,
      },
      pages: snap.pages.map((p) => ({
        slug: p.slug,
        phase: p.phase,
        docType: p.docType,
        title: p.title,
        summary: p.summary,
        state: snap.iterationStates[p.slug] ?? "open",
      })),
      collections: counts,
      drift: {
        driftedCount: snap.drift.driftedCount,
        freshCount: snap.drift.freshCount,
      },
      archivedIterations: snap.iterations.length,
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
        staleReasons: driftNode.staleReasons,
      },
      directUpstreams: driftNode?.directUpstreams ?? [],
      directDownstreams: driftNode?.directDownstreams ?? [],
      relatedComments,
    };
  }

  // --- Initiatives & Playbooks ---

  async listPlaybooks(): Promise<readonly Playbook[]> {
    const snap = await this.getSnapshot();
    return snap.playbooks;
  }

  async listTemplates(): Promise<readonly DocumentTemplate[]> {
    const snap = await this.getSnapshot();
    return snap.templates;
  }

  async listInitiatives(): Promise<readonly InitiativeSummary[]> {
    await this.ensureInitialized();
    return this.#repo.listInitiatives();
  }

  async createInitiative(input: {
    readonly title: string;
    readonly goal?: string;
    readonly playbookId?: string;
  }): Promise<WorkspaceConfig> {
    return this.runExclusive(async () => {
      await this.ensureInitialized();
      const defaultPbId =
        input.playbookId ??
        this.#registry.defaultBundle()?.manifest.id ??
        "default";
      const cfg = await this.#repo.createInitiative({
        title: input.title,
        goal: input.goal ?? "",
        playbookId: defaultPbId,
      });
      this.#notify("workspace-updated");
      return cfg;
    });
  }

  async switchInitiative(id: string): Promise<WorkspaceConfig> {
    return this.runExclusive(async () => {
      await this.ensureInitialized();
      await this.#repo.setActiveInitiativeId(id);
      const cfg = await this.#repo.getConfig();
      await this.#maybeAutoMigrateOnOpen(cfg);
      this.#notify("workspace-updated");
      return this.#repo.getConfig();
    });
  }

  async deleteInitiative(id: string): Promise<void> {
    return this.runExclusive(async () => {
      await this.ensureInitialized();
      await this.#repo.deleteInitiative(id);
      await this.#tasks.refreshStored();
      this.#notify("workspace-updated");
    });
  }

  getConfig(): Promise<WorkspaceConfig> {
    return this.#repo.getConfig();
  }

  async updateConfig(patch: {
    readonly title?: string;
    readonly goal?: string;
    readonly enabledPhases?: readonly PhaseId[];
    /** Null removes the limit. */
    readonly agentLimitPerDay?: number | null;
  }): Promise<WorkspaceConfig> {
    return this.#change(async () => {
      const snap = await this.getSnapshot();
      const { agentLimitPerDay: limitBefore, ...config } = snap.config;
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
        : snap.config.enabledPhases;

      const updated: WorkspaceConfig = {
        ...config,
        ...(limit === undefined ? {} : { agentLimitPerDay: limit }),
        ...(patch.title !== undefined ? { title: patch.title } : {}),
        ...(patch.goal !== undefined ? { goal: patch.goal } : {}),
        enabledPhases: nextEnabled,
        updatedAt: nowIso(),
      };
      await this.#repo.saveConfig(updated);
      this.#notify("workspace-updated");
      return updated;
    });
  }

  async scaffoldMissingTemplates(
    phaseFilter?: PhaseId,
  ): Promise<readonly PageDocument[]> {
    return this.#change(async () => {
      const snap = await this.getSnapshot();
      const existingSlugs = new Set(snap.pages.map((p) => p.slug));
      const enabled = new Set(snap.config.enabledPhases);
      const created: PageDocument[] = [];
      const now = nowIso();

      for (const tpl of snap.templates) {
        if (!tpl.autoScaffold) continue;
        if (phaseFilter && tpl.defaultPhase !== phaseFilter) continue;
        if (!phaseFilter && !enabled.has(tpl.defaultPhase)) continue;
        if (existingSlugs.has(tpl.defaultSlug)) continue;
        const page: PageDocument = {
          slug: tpl.defaultSlug,
          phase: tpl.defaultPhase,
          docType: tpl.id,
          order: tpl.defaultOrder,
          ...(tpl.defaultParentSlug
            ? { parentSlug: tpl.defaultParentSlug }
            : {}),
          title: tpl.defaultTitle,
          summary: tpl.defaultSummary,
          body: tpl.initialBody,
          updatedAt: now,
        };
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

  async listPages(phase?: PhaseId): Promise<readonly PageDocument[]> {
    const snap = await this.getSnapshot();
    return phase ? snap.pages.filter((p) => p.phase === phase) : snap.pages;
  }

  async getPage(slug: string): Promise<PageDocument | null> {
    const snap = await this.getSnapshot();
    return snap.pages.find((p) => p.slug === slug) ?? null;
  }

  async upsertPage(
    input: PageInput & {
      /** Reject the write unless this is still the stored revision. */
      readonly ifRevision?: string;
    },
  ): Promise<PageDocument> {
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
    readonly page: PageDocument;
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
        docType: existing.docType,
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
  }): Promise<PageDocument> {
    return this.#change(async () => {
      const existing = await this.getPage(input.slug);
      if (!existing) throw new Error(`Page "${input.slug}" not found`);
      return this.upsertPage({
        slug: existing.slug,
        phase: input.phase,
        docType: existing.docType,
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
      await this.ensureInitialized();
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

  async getRecord(
    collection: string,
    id: string,
  ): Promise<CollectionRecord | null> {
    await this.ensureInitialized();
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

  /** Validates a record and lets the Playbook check it, without saving it. */
  #prepareRecord(
    snap: Pick<WorkspaceSnapshot, "playbook" | "records" | "comments">,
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
    const pages = new Map<string, PageDocument>();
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
      await this.ensureInitialized();
      const existing = await this.#repo.getRecord(collection, id);
      if (!existing) return { deleted: false };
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
      await this.ensureInitialized();
      const comment: Comment = {
        id: makeId("cmt"),
        phase: input.phase,
        target: input.target,
        author: input.author ?? "human",
        body: input.body,
        status: input.status ?? "queued",
        ...(input.context ? { context: input.context } : {}),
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
      await this.ensureInitialized();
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
      await this.ensureInitialized();
      await this.#repo.deleteComment(id);
      this.#notify("comment-updated");
    });
  }

  async flushQueuedComments(
    target: SignalTarget = "workspace",
  ): Promise<Signal | null> {
    return this.#change(async () => {
      await this.ensureInitialized();
      const comments = await this.#repo.listComments();
      const queued = comments.filter(
        (c) =>
          c.status === "queued" &&
          Boolean(c.context?.selfDev) === (target === "self-dev"),
      );
      if (queued.length === 0) return null;

      const signal = await this.emitSignal({
        mode: queued.length === 1 ? "single" : "batch",
        signalTarget: target,
        items: queued.map((c) => ({
          action:
            target === "self-dev"
              ? "self-dev-edit"
              : queued.length === 1
                ? "comment"
                : "batch-comments",
          phase: c.phase,
          target: c.target,
          message: c.body,
          ...(c.agent ? { agent: c.agent } : {}),
          ...threadFor(comments, c),
          metadata: {
            commentId: c.id,
            commentStatus: "sent",
            ...(c.context ? { context: c.context } : {}),
          },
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
    readonly mode: SignalMode;
    readonly signalTarget?: SignalTarget;
    readonly items: readonly SignalItem[];
  }): Promise<Signal> {
    return this.#change(() => this.#tasks.emit(input));
  }

  /** True if a task continues once an agent receives this record, such as an answered question. */
  async isAwaited(collection: string, id: string): Promise<boolean> {
    return this.#tasks.isAwaited({ collection, id });
  }

  /** Ids of the sources of this kind that an agent has, or can still pick up. */
  async listUnfinishedSources(kind: string): Promise<readonly string[]> {
    return this.#tasks.unfinishedSources(kind);
  }

  /** The execution that a source still belongs to, because its last task was not done. */
  async findOpenExecution(source: TaskSource): Promise<string | undefined> {
    return this.#tasks.openExecution(source);
  }

  /**
   * Claims everything an agent can do now in the next signal: tasks that are ready, and tasks
   * whose claim expired because the agent holding them went away.
   */
  async claimNextPendingSignal(
    target?: SignalTarget,
    leaseMs: number = DEFAULT_CLAIM_LEASE_MS,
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
    await this.ensureInitialized();
    const claimed = await this.#tasks.claimNext(
      target,
      leaseMs,
      onSkipped,
      by,
      only,
    );
    if (!claimed) return null;
    const work = await this.#tasks.prepare(claimed.work);
    const { together } = claimed;
    const contextBundle = await this.inInitiative(
      work.signal.initiativeId ?? "",
      () => this.#buildWarmSignalContext(work.items[0]),
    );
    return { ...work, together, ...(contextBundle ? { contextBundle } : {}) };
  }

  async #buildWarmSignalContext(
    first: SignalItem | undefined,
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
    leaseMs: number = DEFAULT_CLAIM_LEASE_MS,
  ): Promise<Signal> {
    return this.#tasks.renew(id, claimId, leaseMs);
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
    initiativeId: string,
    active: Omit<ActiveAgents, "expiresAt"> | null,
    ttlMs: number = ACTIVE_AGENTS_TTL_MS,
  ): Promise<void> {
    await this.runExclusive(async () => {
      const { [initiativeId]: before, ...others } =
        await this.#repo.getActiveAgents();
      const expiresAt = new Date(Date.now() + ttlMs).toISOString();
      await this.#repo.saveActiveAgents({
        ...others,
        ...(active ? { [initiativeId]: { ...active, expiresAt } } : {}),
      });
      const same =
        before &&
        active &&
        Date.parse(before.expiresAt) > Date.now() &&
        Bun.deepEquals(
          [before.agents, before.instances],
          [active.agents, active.instances],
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
    leaseMs: number,
    by: Pick<InstanceClaimant, "agent" | "instance">,
  ): Promise<ClaimedWork> {
    await this.#assertWritable();
    return this.#tasks.startMessage(message, leaseMs, by);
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
  async listExternalAgents(): Promise<readonly ExternalAgentState[]> {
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
    const { id, initiativeId, capabilities } = agent;
    if (!EXTERNAL_AGENT_ID.test(id)) {
      throw new Error(
        `Invalid agent "${id}": use lowercase letters, digits, dots, and dashes, such as claude-code.`,
      );
    }
    const catalogs = this.#registry
      .list()
      .map((b) => this.#registry.agents(b.manifest.id));
    if (catalogs.some((c) => c.agents.some((a) => a.id === id))) {
      throw new Error(
        `"${id}" is a built-in agent. Use another name for your own agent.`,
      );
    }
    this.#checkCapabilities(capabilities);
    return this.runExclusive(async () => {
      const initiatives = await this.#repo.listInitiatives();
      if (!initiatives.some((i) => i.id === initiativeId)) {
        throw new Error(`Initiative "${initiativeId}" not found`);
      }
      const agents = await this.#repo.getExternalAgents();
      const isSame = (a: ExternalAgent) =>
        a.id === id && a.initiativeId === initiativeId;
      const listeningUntil = new Date(Date.now() + ttlMs).toISOString();
      const saved = agents.find(isSame);
      const keepsChange =
        saved?.before !== undefined &&
        [saved.before, saved].some((p) => isSameProfile(p, agent));
      const { name, capabilities: can, ...rest } = agent;
      const profile = keepsChange ? saved : agent;
      const next: ExternalAgent = {
        ...rest,
        name: profile.name,
        ...(profile.capabilities ? { capabilities: profile.capabilities } : {}),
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
   * Changes the name and the capabilities of an agent in this initiative. Its id stays, so threads
   * and tasks that wait for it still find it.
   */
  async changeExternalAgent(
    id: string,
    profile: ExternalAgentProfile,
  ): Promise<void> {
    const name = profile.name.trim();
    if (!name) throw new Error("The agent needs a name.");
    this.#checkCapabilities(profile.capabilities);
    await this.runExclusive(async () => {
      const { id: initiativeId } = await this.#repo.getConfig();
      const agents = await this.#repo.getExternalAgents();
      const here = agents.filter((a) => a.initiativeId === initiativeId);
      const agent = here.find((a) => a.id === id);
      if (!agent) throw new Error(`There is no external agent "${id}".`);
      const others = [
        ...(await this.listAgents()).agents,
        ...here.filter((a) => a !== agent),
      ];
      if (others.some((a) => a.name.toLowerCase() === name.toLowerCase())) {
        throw new Error(`Another agent is called ${name} already.`);
      }
      const { capabilities: _can, ...rest } = agent;
      const next: ExternalAgent = {
        ...rest,
        name,
        ...(profile.capabilities?.length
          ? { capabilities: profile.capabilities }
          : {}),
        before: agent.before ?? {
          name: agent.name,
          ...(agent.capabilities ? { capabilities: agent.capabilities } : {}),
        },
      };
      await this.#repo.saveExternalAgents(
        agents.map((a) => (a === agent ? next : a)),
      );
      this.#notify("signal-updated");
    });
  }

  #checkCapabilities(capabilities: readonly string[] | undefined): void {
    const known = new Set(
      this.#registry
        .list()
        .flatMap((b) =>
          this.#registry.agents(b.manifest.id).capabilities.map((k) => k.id),
        ),
    );
    const unknown = capabilities?.find((c) => !known.has(c));
    if (unknown) {
      throw new Error(
        `Unknown capability "${unknown}". Known: ${[...known].sort().join(", ")}.`,
      );
    }
  }

  /** Takes an agent that is not there from the list. It comes back when it listens again. */
  async forgetExternalAgent(id: string): Promise<void> {
    await this.runExclusive(async () => {
      const initiativeId = await this.#repo.getActiveInitiativeId();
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
          s.tasks?.some(
            (t) => t.claimId === claimId && !t.instance && t.agent === a.id,
          ),
      ),
    );
    if (!agent) return undefined;
    const { listeningUntil: _until, before: _before, ...rest } = agent;
    const initiatives = await this.#repo.listInitiatives();
    // The work can still be finished if its initiative is gone.
    if (initiatives.some((i) => i.id === agent.initiativeId)) {
      await this.announceExternalAgent(rest);
    }
    return agent;
  }

  getActiveAgents(): Promise<Readonly<Record<string, ActiveAgents>>> {
    return this.#repo.getActiveAgents();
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
   * Saves a question of an agent for the user, and lets the tasks wait for the answer. With `id`,
   * they wait for a question that somebody asked already. `answer` is set if there is one already,
   * and then the tasks go on. With `more`, they wait until all questions have an answer.
   */
  async ask(input: {
    readonly claimId: string;
    readonly taskIds: readonly string[];
    readonly leaseMs?: number;
    readonly question?: AskedQuestion;
    readonly more?: readonly AskedQuestion[];
    readonly id?: string;
    readonly pages: readonly string[];
  }): Promise<{
    readonly id: string;
    readonly collection: string;
    readonly question: AskedQuestion;
    readonly more?: readonly {
      readonly id: string;
      readonly question: AskedQuestion;
    }[];
    readonly answer?: string;
  }> {
    const { claimId, taskIds, leaseMs, question, more = [], pages } = input;
    const support = await this.#questions();
    const { collection } = support;
    const lost = (await this.checkTasks(claimId, taskIds)).find((t) => !t.held);
    if (lost) throw new Error(lost.reason ?? `You do not have "${lost.id}".`);
    for (const slug of pages) {
      if (!(await this.getPage(slug))) {
        throw new Error(`There is no page "${slug}".`);
      }
    }
    const id = input.id ?? makeId("q");
    if (question) {
      await this.upsertRecord(collection, support.create(question), id);
    }
    const others: { id: string; question: AskedQuestion }[] = [];
    for (const other of more) {
      const otherId = makeId("q");
      await this.upsertRecord(collection, support.create(other), otherId);
      others.push({ id: otherId, question: other });
    }
    const { answer, answers } = await this.finishTasks({
      claimId,
      taskIds,
      result: "waiting",
      ...waitingFor(
        [id, ...others.map((o) => o.id)].map((i) => ({ collection, id: i })),
      ),
      waitingPages: pages,
      ...(leaseMs ? { leaseMs } : {}),
    });
    const record = await this.getRecord(collection, id);
    if (!record) throw new Error(`There is no question "${id}".`);
    return {
      id,
      collection,
      question: support.read(record),
      ...(others.length > 0 ? { more: others } : {}),
      ...(answer
        ? { answer: await this.readAnswers(answers ?? [answer]) }
        : {}),
    };
  }

  /** Saves what the user answered. Whoever waits for it can go on. */
  async answerQuestion(
    id: string,
    answer: { readonly selected: readonly number[]; readonly text: string },
  ): Promise<void> {
    const support = await this.#questions();
    await this.runExclusive(async () => {
      const record = await this.getRecord(support.collection, id);
      if (!record) throw new Error(`There is no question "${id}".`);
      const bundle = this.#getActiveBundle(
        (await this.getSnapshot()).playbook.id,
      );
      if (bundle?.isRecordSettled?.(record)) {
        throw new Error("This question has an answer already.");
      }
      if (answer.selected.length === 0 && !answer.text.trim()) {
        throw new Error("The answer is empty.");
      }
      await this.upsertRecord(
        support.collection,
        support.answer(record, answer),
        id,
      );
    });
  }

  /** See `SignalTasks.whyGone`. */
  async whyGone(taskIds: readonly string[]): Promise<string | null> {
    return this.#tasks.whyGone(taskIds);
  }

  /** The answers to questions in the words of the user. */
  async readAnswers(records: readonly CollectionRecord[]): Promise<string> {
    const support = await this.#questions();
    const [first, ...others] = records;
    if (first && others.length === 0) return support.answerText(first);
    return records
      .map((r) => `- ${support.read(r).title}: ${support.answerText(r)}`)
      .join("\n");
  }

  async #questions(): Promise<QuestionSupport> {
    const { playbook } = await this.getSnapshot();
    const support = this.#getActiveBundle(playbook.id)?.questions;
    if (support) return support;
    throw new Error(
      "The Playbook of this initiative has no questions, so nothing can wait for one. Finish the task as skipped, and say what you need to know.",
    );
  }

  /** What others did or do, for the sources that agents can read about. */
  async listSourceOverview(): Promise<readonly SourceOverview[]> {
    await this.ensureInitialized();
    return this.#tasks.overview();
  }

  /** The changes of a source, or of one file, page, or record. Null if they are not here. */
  async readSourceChanges(
    source: SourceOverview,
    only?: string,
  ): Promise<string | null> {
    const taskId = source.result?.taskId;
    return (taskId && (await this.#changes?.read(taskId, only))) ?? null;
  }

  /** Finishes all remaining work of a signal. Omitting `claimId` skips the ownership check. */
  async acknowledgeSignal(
    id: string,
    summary: string,
    claimId?: string,
  ): Promise<Signal> {
    return this.#tasks.acknowledge(id, summary, claimId);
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
      await this.ensureInitialized();
      const inbox = (await this.#repo.listInbox()).map((e) =>
        !id || e.id === id ? { ...e, read: true } : e,
      );
      await this.#repo.saveInbox(inbox);
      this.#notify("workspace-updated");
    });
  }

  async deleteInboxItem(id: string): Promise<void> {
    return this.runExclusive(async () => {
      await this.ensureInitialized();
      const inbox = (await this.#repo.listInbox()).filter((e) => e.id !== id);
      await this.#repo.saveInbox(inbox);
      this.#notify("workspace-updated");
    });
  }

  async clearInbox(): Promise<void> {
    return this.runExclusive(async () => {
      await this.ensureInitialized();
      await this.#repo.saveInbox([]);
      this.#notify("workspace-updated");
    });
  }

  // --- Drift & Alignment (Core Primitive + Playbook Policy) ---

  async markArtifactsReconciled(ids?: readonly ArtifactId[]): Promise<{
    readonly reconciled: readonly ArtifactId[];
    readonly driftedCount: number;
    readonly freshCount: number;
  }> {
    return this.#change(async () => {
      const snap = await this.getSnapshot();
      const targetIds =
        ids && ids.length > 0 ? ids : snap.drift.nodes.map((n) => n.id);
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
        freshCount: updated.drift.freshCount,
      };
    });
  }

  // --- Core Archive Lifecycle Contract (Replaces legacy Absorb & Remove) ---

  async closeIteration(summary?: string): Promise<ArchivedIteration> {
    return this.#changeSource(async () => {
      const snap = await this.getSnapshot();
      const bundle = this.#getActiveBundle(snap.playbook.id);
      const archivePolicy = bundle?.archive ?? snap.playbook.archive;

      const settledPages = snap.pages.filter((p) => {
        if (snap.iterationStates[p.slug] !== "settled") return false;
        const tpl = resolveDocumentTemplate(p.docType, snap.templates);
        return (tpl.archivePolicy ?? "archive-on-close") === "archive-on-close";
      });

      if (settledPages.length === 0) {
        throw new Error(
          "No settled archivable pages ready to close. Align pages and satisfy the active Playbook's settlement policy first.",
        );
      }

      const pagesByPhase: Record<PhaseId, ArchivedIterationPage[]> = {};
      for (const p of settledPages) {
        const bucket = pagesByPhase[p.phase] ?? [];
        bucket.push(toArchivedIterationPage(p));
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
      const specs = bundle?.collections ?? [];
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
            settledPages,
            spec?.summarize,
          ).map((r) => r.id);
        }
      }

      // Optional Playbook onCloseIteration hook (deterministic cleanup / custom artifacts)
      let customArtifacts: Readonly<Record<string, unknown>> | undefined;
      if (archivePolicy?.onCloseIteration) {
        const hookResult = await archivePolicy.onCloseIteration({
          pagesToArchive: settledPages,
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
      const iteration: ArchivedIteration = {
        id: makeId("iter"),
        number: nextNumber,
        closedAt,
        summary:
          summary?.trim() ||
          `Iteration #${nextNumber} (${settledPages.length} settled page${settledPages.length === 1 ? "" : "s"})`,
        pagesByPhase,
        phaseSnapshots,
        ...(Object.keys(collectionsSnapshot).length > 0
          ? { collections: collectionsSnapshot }
          : {}),
        ...(customArtifacts ? { artifacts: customArtifacts } : {}),
        ...(snap.impactReport.summary
          ? { impactSummary: snap.impactReport.summary }
          : {}),
      };

      await this.#repo.saveIteration(iteration);
      for (const p of settledPages) {
        await this.#repo.deletePage(p.slug);
      }

      this.#notify("workspace-updated");
      return iteration;
    });
  }

  async listIterations(): Promise<readonly ArchivedIteration[]> {
    const snap = await this.getSnapshot();
    return snap.iterations;
  }

  // --- Impact (Core Raw Telemetry + Recorded Measures Store) ---

  async saveImpactReport(input: {
    readonly summary: string;
    readonly overallVerdict?: ImpactVerdict | null;
    readonly recordedMeasures: readonly RecordedImpactMeasure[];
  }): Promise<ImpactReportDocument> {
    return this.#change(async () => {
      await this.ensureInitialized();
      const doc: ImpactReportDocument = {
        summary: input.summary,
        ...(input.overallVerdict
          ? { overallVerdict: input.overallVerdict }
          : {}),
        recordedMeasures: input.recordedMeasures,
        updatedAt: nowIso(),
      };
      await this.#repo.saveImpactReport(doc);
      this.#notify("workspace-updated");
      return doc;
    });
  }

  // --- Validation (Core + Playbook Validators + Optional Mermaid Parser) ---

  async validateWorkspace(): Promise<WorkspaceValidationReport> {
    const snap = await this.getSnapshot();
    const bundle = this.#getActiveBundle(snap.playbook.id);
    const mermaidBlocks = extractMermaidBlocks(snap.pages);
    const mermaidFailures =
      this.#diagramValidator && mermaidBlocks.length > 0
        ? await this.#diagramValidator.validateMermaidBlocks(mermaidBlocks)
        : [];

    return evaluateWorkspaceValidation({
      ...missingPlaybook(snap.config, snap.playbook),
      pages: snap.pages,
      templates: snap.templates,
      playbook: snap.playbook,
      records: snap.records,
      collections: bundle?.collections ?? [],
      comments: snap.comments,
      iterations: snap.iterations,
      mermaidFailures,
      ...(bundle?.validators ? { extraValidators: bundle.validators } : {}),
      agents: this.#registry.agents(snap.playbook.id),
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
    const bundle = this.#getActiveBundle(snap.playbook.id);
    const records = buildSearchRecords({
      docs: docsReport ?? null,
      workspace: {
        initiativeId: snap.activeInitiativeId,
        pages: snap.pages,
        records: snap.records,
        collections: bundle?.collections ?? [],
        comments: snap.comments,
        iterations: snap.iterations,
      },
    });
    const index = new AtelierSearchIndex(records);
    return {
      hits: index.search(query, filter),
      groups: index.searchGrouped(query, filter),
    };
  }

  // --- Storage-Agnostic Playbook Migrations ---

  async planMigration(): Promise<MigrationPlan> {
    const snap = await this.#repo.getSnapshot();
    const bundle = this.#getActiveBundle(snap.playbook.id);
    return planWorkspaceMigration(
      {
        config: snap.config,
        pages: snap.pages,
        templates: snap.templates,
        iterations: snap.iterations,
        records: snap.records,
      },
      snap.validation,
      snap.playbook,
      bundle?.migrations ?? [],
    );
  }

  async runPlaybookMigration(
    options: {
      readonly applyDeterministic?: boolean;
      readonly emitSignal?: boolean;
    } = {},
  ): Promise<AutoMigrationResult> {
    return this.runExclusive(async () => {
      const snap = await this.#repo.getSnapshot();
      const bundle = this.#registry.get(snap.playbook.id);
      const plan = await this.planMigration();
      const appliedDeterministic: string[] = [];

      if (options.applyDeterministic) {
        // 1. Core container deterministic fixes
        for (const item of plan.deterministic) {
          if (item.action?.op === "prune-invalid-phases") {
            const cfg = await this.#repo.getConfig();
            await this.#repo.saveConfig({
              ...cfg,
              enabledPhases: item.action.nextEnabledPhases,
              updatedAt: nowIso(),
            });
            appliedDeterministic.push(item.id);
          }
        }

        // 2. Playbook storage-agnostic logical migrations
        const migCtx: LogicalMigrationContext = {
          config: await this.#repo.getConfig(),
          pages: await this.#repo.listPages(),
          iterations: await this.#repo.listIterations(),
          listRecords: (col) => this.#repo.listRecords(col),
          upsertRecord: async (col, id, data) => {
            await this.#repo.saveRecord(col, {
              id,
              collection: col,
              data,
              updatedAt: nowIso(),
            });
          },
          deleteRecord: (col, id) => this.#repo.deleteRecord(col, id),
          savePage: (page) => this.#repo.savePage(page),
          saveIteration: (iter) => this.#repo.saveIteration(iter),
          updateConfig: async (patch) => {
            const cur = await this.#repo.getConfig();
            await this.#repo.saveConfig({
              ...cur,
              ...patch,
              updatedAt: nowIso(),
            });
          },
        };

        for (const item of plan.deterministic) {
          if (!item.playbookStepId) continue;
          const step = bundle?.migrations?.find(
            (s) => s.id === item.playbookStepId,
          );
          if (step?.apply) {
            await step.apply(migCtx);
            appliedDeterministic.push(item.id);
          }
        }

        // Stamp Playbook version once deterministic steps complete
        if (bundle) {
          const cur = await this.#repo.getConfig();
          if (
            compareVersions(cur.playbookVersion, bundle.manifest.version) < 0
          ) {
            await this.#repo.saveConfig({
              ...cur,
              playbookVersion: bundle.manifest.version,
              updatedAt: nowIso(),
            });
          }
        }
      }

      let emittedMigrateSignalId: string | undefined;
      if (options.emitSignal && plan.llmPrompt) {
        const sig = await this.emitSignal({
          mode: "single",
          signalTarget: "workspace",
          items: [
            {
              action: "migrate",
              message: plan.llmPrompt,
              metadata: {
                playbookId: plan.playbookId,
                fromVersion: plan.fromVersion,
                toVersion: plan.toVersion,
                itemCount: plan.llmAssisted.length,
              },
            },
          ],
        });
        emittedMigrateSignalId = sig.id;
      }

      if (appliedDeterministic.length > 0) {
        this.#notify("workspace-updated");
      }

      return {
        ran: appliedDeterministic.length > 0 || Boolean(emittedMigrateSignalId),
        fromVersion: plan.fromVersion,
        toVersion: plan.toVersion,
        appliedDeterministic,
        ...(emittedMigrateSignalId ? { emittedMigrateSignalId } : {}),
      };
    });
  }
}
