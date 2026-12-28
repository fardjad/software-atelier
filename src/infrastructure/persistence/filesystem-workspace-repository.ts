import { AsyncLocalStorage } from "node:async_hooks";
import { existsSync, statSync } from "node:fs";
import { mkdir, readdir, rename, rm, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import YAML from "yaml";
import type { KnownTools } from "../../application/agent-tools.ts";
import { CORE_DATA_VERSION } from "../../application/core-upgrades.ts";
import type {
  WorkspaceRepository,
  WorkspaceSnapshot,
} from "../../application/ports/workspace-repository.ts";
import {
  readPersonalSettings,
  readSharedSettings,
} from "../../application/role-settings.ts";
import {
  assertCurrentVersions,
  completeLocalVersions,
  type GatePlaybook,
  type LocalVersions,
  OLDEST_DATA_VERSION,
  type StoredInitiativeVersion,
  type StoredVersions,
} from "../../application/upgrade-gate.ts";
import {
  type ActiveAgents,
  type ArchivedIteration,
  type CollectionRecord,
  type Comment,
  computePageRevision,
  computeRecordRevision,
  type DependencyBaseline,
  type DocumentTemplate,
  type DocumentType,
  deriveIterationStates,
  type ExternalAgent,
  emptyDependencyBaseline,
  evaluateDependencyDrift,
  evaluateImpactReport,
  evaluateWorkspaceValidation,
  type ImpactReportDocument,
  type InboxEntry,
  type InitiativeSummary,
  mergePlaybooks,
  missingPlaybook,
  normalizeEnabledPhases,
  type PageDocument,
  type PersonalSettings,
  type PhaseId,
  type Playbook,
  type PlaybookBundle,
  type RoleSettings,
  resolvePlaybook,
  roleCatalogOf,
  type Signal,
  type WorkspaceConfig,
} from "../../model/index.ts";
import { WorkspaceLock } from "./workspace-lock.ts";

/** Replaces a file in one step so readers never see it empty or half-written. */
async function writeFileAtomic(path: string, content: string): Promise<void> {
  const tmp = `${path}.${crypto.randomUUID()}.tmp`;
  try {
    await Bun.write(tmp, content);
    await rename(tmp, path);
  } catch (err) {
    await unlink(tmp).catch(() => {});
    throw err;
  }
}

async function writeJsonAtomic(path: string, value: unknown): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFileAtomic(path, `${JSON.stringify(value, null, 2)}\n`);
}

/** Whether everything has a version. */
function isComplete({ stored }: { readonly stored: StoredVersions }): boolean {
  const { versions } = stored.local;
  if (stored.coreDataVersion === undefined || !versions) return false;
  return stored.initiatives.every((i) => versions.initiatives[i.id]);
}

function formatMarkdownPage(page: PageDocument): string {
  const frontmatter = YAML.stringify({
    slug: page.slug,
    type: page.docType,
    phase: page.phase,
    order: page.order,
    ...(page.parentSlug ? { parentSlug: page.parentSlug } : {}),
    ...(page.dependsOn && page.dependsOn.length > 0
      ? { dependsOn: [...page.dependsOn] }
      : {}),
    title: page.title,
    summary: page.summary,
    ...(page.guidance ? { guidance: page.guidance } : {}),
    updatedAt: page.updatedAt,
  }).trimEnd();
  return `---\n${frontmatter}\n---\n\n${page.body.trimEnd()}\n`;
}

function parseMarkdownPage(
  raw: string,
  fallbackSlug: string,
  defaultPhase: PhaseId,
): PageDocument {
  const match = raw.match(/^---\n([\s\S]*?)\n---\n*([\s\S]*)$/);
  if (!match) {
    return {
      slug: fallbackSlug,
      phase: defaultPhase,
      docType: "note",
      order: 100,
      title: fallbackSlug,
      summary: "",
      body: raw.trim(),
      updatedAt: new Date().toISOString(),
    };
  }
  const meta = YAML.parse(match[1] ?? "") as Partial<PageDocument> & {
    type?: DocumentType;
  };
  return {
    slug: meta.slug ?? fallbackSlug,
    phase: meta.phase ?? defaultPhase,
    docType: meta.type ?? meta.docType ?? "note",
    order: typeof meta.order === "number" ? meta.order : 100,
    ...(meta.parentSlug ? { parentSlug: meta.parentSlug } : {}),
    ...(Array.isArray(meta.dependsOn) && meta.dependsOn.length > 0
      ? { dependsOn: meta.dependsOn.map(String) }
      : {}),
    title: meta.title ?? fallbackSlug,
    summary: meta.summary ?? "",
    ...(meta.guidance ? { guidance: meta.guidance } : {}),
    body: (match[2] ?? "").trim(),
    updatedAt: meta.updatedAt ?? new Date().toISOString(),
  };
}

interface WorkspaceIndexFile {
  readonly activeInitiativeId: string;
}

function safeRecordFilename(id: string): string {
  return `${id.replace(/[^a-zA-Z0-9._-]/g, "_")}.json`;
}

const VALID_COLLECTION_RE = /^[a-z0-9][a-z0-9_-]*$/;

export class FilesystemWorkspaceRepository implements WorkspaceRepository {
  readonly #dir: string;
  #bundles: readonly PlaybookBundle[];
  #lock: WorkspaceLock | undefined;
  readonly #namedInitiative = new AsyncLocalStorage<string>();

  constructor(
    workspaceDir: string,
    playbookBundles: readonly PlaybookBundle[] = [],
  ) {
    this.#dir = workspaceDir;
    this.#bundles = [...playbookBundles];
  }

  setPlaybookBundles(bundles: readonly PlaybookBundle[]): void {
    this.#bundles = [...bundles];
  }

  get dir(): string {
    return this.#dir;
  }

  #initiativesDir(): string {
    return join(this.#dir, "initiatives");
  }

  #extensionsDir(): string {
    return join(this.#dir, "extensions");
  }

  #localDir(): string {
    return join(this.#dir, ".local");
  }

  #localStatePath(): string {
    return join(this.#localDir(), "state.json");
  }

  #localInitiativeDir(id: string): string {
    return join(this.#localDir(), "initiatives", id);
  }

  #initiativeDir(id: string): string {
    return join(this.#initiativesDir(), id);
  }

  #pagesDir(id: string): string {
    return join(this.#initiativeDir(id), "pages");
  }

  #recordsRootDir(id: string): string {
    return join(this.#initiativeDir(id), "records");
  }

  #collectionDir(id: string, collection: string): string {
    if (!VALID_COLLECTION_RE.test(collection)) {
      throw new Error(
        `Invalid collection name "${collection}": must match /^[a-z0-9][a-z0-9_-]*$/.`,
      );
    }
    return join(this.#recordsRootDir(id), collection);
  }

  #commentsDir(id: string): string {
    return join(this.#initiativeDir(id), "comments");
  }

  #iterationsDir(id: string): string {
    return join(this.#initiativeDir(id), "iterations");
  }

  #impactDir(id: string): string {
    return join(this.#initiativeDir(id), "impact");
  }

  #impactMeasuresDir(id: string): string {
    return join(this.#impactDir(id), "measures");
  }

  async runExclusive<T>(fn: () => Promise<T>): Promise<T> {
    await this.checkVersions();
    return this.#locked(async () => {
      await this.#beforeWrite();
      return fn();
    });
  }

  async #locked<T>(fn: () => Promise<T>): Promise<T> {
    await this.#ensureLocalGitignore();
    this.#lock ??= new WorkspaceLock(join(this.#localDir(), "write.lock"));
    return this.#lock.run(fn);
  }

  // --- Versions of the stored data ---

  #versionPath(): string {
    return join(this.#dir, "workspace.json");
  }

  #localVersionsPath(): string {
    return join(this.#localDir(), "versions.json");
  }

  async checkVersions(): Promise<void> {
    await this.#readVersions();
  }

  /** Throws a `WorkspaceVersionError` if this program does not fit the data. */
  async #readVersions(): Promise<{
    readonly stored: StoredVersions;
    readonly playbooks: readonly GatePlaybook[];
  }> {
    const [stored, playbooks] = await Promise.all([
      this.#storedVersions(),
      this.#gatePlaybooks(),
    ]);
    assertCurrentVersions(stored, playbooks);
    return { stored, playbooks };
  }

  /**
   * A program can run while somebody switches to another branch, so this compares the versions
   * again, and gives new data its version before anything else is saved.
   */
  async #beforeWrite(): Promise<void> {
    if (isComplete(await this.#readVersions())) return;
    await this.#locked(async () => {
      const read = await this.#readVersions();
      if (isComplete(read)) return;
      const { stored, playbooks } = read;
      if (stored.coreDataVersion === undefined) {
        await writeJsonAtomic(this.#versionPath(), {
          coreDataVersion: CORE_DATA_VERSION,
        });
      }
      await writeJsonAtomic(
        this.#localVersionsPath(),
        completeLocalVersions(stored, playbooks),
      );
    });
  }

  async #storedVersions(): Promise<StoredVersions> {
    const shared = await this.#readJson<{
      readonly coreDataVersion?: unknown;
    } | null>(this.#versionPath(), null);
    const local = await this.#readJson<LocalVersions | null>(
      this.#localVersionsPath(),
      null,
    );
    const ids = await readdir(this.#initiativesDir()).catch(
      () => [] as string[],
    );
    const configs = await Promise.all(
      ids.map(async (folder) => {
        const name = "workspace.json";
        const config = await this.#readJson<WorkspaceConfig | null>(
          join(this.#initiativeDir(folder), name),
          null,
        );
        return config && { config, file: `initiatives/${folder}/${name}` };
      }),
    );
    const found = configs.filter((c) => c !== null);
    // Usually everything has a version, so the rest of the data does not have to be read.
    const isKnown =
      local !== null && found.every((c) => local.initiatives[c.config.id]);
    const withData = isKnown
      ? new Set<string>()
      : await this.#initiativesWithLocalData();
    const initiatives = found.map(
      ({ config, file }): StoredInitiativeVersion => ({
        id: config.id,
        title: config.title,
        file,
        playbookId: config.playbookId,
        ...(typeof config.playbookDataVersion === "number"
          ? { playbookDataVersion: config.playbookDataVersion }
          : {}),
        hasLocalData:
          withData.has(config.id) ||
          local?.initiatives[config.id] !== undefined,
      }),
    );
    return {
      dir: this.#dir,
      ...(typeof shared?.coreDataVersion === "number"
        ? { coreDataVersion: shared.coreDataVersion }
        : {}),
      isNew: shared === null && initiatives.length === 0,
      initiatives,
      local: {
        ...(local ? { versions: local } : {}),
        isNew: withData.size === 0,
      },
    };
  }

  /**
   * The initiatives that `.local/` has anything about, and an empty id for data that does not say
   * where it belongs. Files that Atelier creates by itself do not count.
   */
  async #initiativesWithLocalData(): Promise<ReadonlySet<string>> {
    const names = (dir: string) => readdir(dir).catch(() => [] as string[]);
    const inFile = <T>(path: string, fallback: T) =>
      this.#readJson(path, fallback).catch(() => fallback);
    const [folders, runs, usage, personal, signals, inbox] = await Promise.all([
      names(join(this.#localDir(), "initiatives")),
      names(this.#agentsPath("runs")),
      names(this.#agentsPath("usage")),
      inFile<Record<string, unknown>>(this.#agentsPath("personal.json"), {}),
      inFile<Signal[]>(join(this.#localDir(), "signals.json"), []),
      inFile<InboxEntry[]>(join(this.#localDir(), "inbox.json"), []),
    ]);
    return new Set([
      ...folders,
      ...runs,
      ...usage.map((name) => decodeURIComponent(name.replace(/\.jsonl$/, ""))),
      ...Object.keys(personal),
      ...[...signals, ...inbox].map((e) => e.initiativeId ?? ""),
    ]);
  }

  /** The gate has to work even if an extension is broken, so this skips what it cannot read. */
  async #gatePlaybooks(): Promise<readonly GatePlaybook[]> {
    const declared = await this.listExtensionPlaybooks().catch(() => []);
    return [...this.#bundles.map((b) => b.manifest), ...declared];
  }

  async #readJson<T>(path: string, fallback: T): Promise<T> {
    const file = Bun.file(path);
    if (!(await file.exists())) return fallback;
    const text = await file.text();
    if (!text.trim()) return fallback;
    return JSON.parse(text) as T;
  }

  async #writeJson(path: string, value: unknown): Promise<void> {
    await this.#beforeWrite();
    await writeJsonAtomic(path, value);
  }

  async #ensureLocalGitignore(): Promise<void> {
    await mkdir(this.#localDir(), { recursive: true });
    const gitignorePath = join(this.#localDir(), ".gitignore");
    if (!(await Bun.file(gitignorePath).exists())) {
      await Bun.write(gitignorePath, "*\n!.gitignore\n");
    }
  }

  async #writeRecordDir<T extends { readonly id: string }>(
    dir: string,
    items: readonly T[],
  ): Promise<void> {
    await mkdir(dir, { recursive: true });
    const desired = new Set<string>();
    for (const item of items) {
      const name = safeRecordFilename(item.id);
      desired.add(name);
      await this.#writeJson(join(dir, name), item);
    }
    const existing = await readdir(dir).catch(() => [] as string[]);
    for (const file of existing) {
      if (file.endsWith(".json") && !desired.has(file)) {
        await unlink(join(dir, file)).catch(() => {});
      }
    }
  }

  async #readRecordDir<T>(dir: string): Promise<T[]> {
    const files = (await readdir(dir).catch(() => [] as string[]))
      .filter((f) => f.endsWith(".json"))
      .sort();
    const out: T[] = [];
    for (const f of files) {
      const parsed = await this.#readJson<T | null>(join(dir, f), null);
      if (parsed !== null) out.push(parsed);
    }
    return out;
  }

  async #listAllPlaybooks(): Promise<readonly Playbook[]> {
    const extPlaybooks = await this.listExtensionPlaybooks();
    const extTemplates = await this.listExtensionTemplatesByPlaybook();
    return mergePlaybooks(
      this.#bundles.map((b) => b.manifest),
      extPlaybooks,
      extTemplates,
    );
  }

  async ensureInitialized(
    title = "Untitled Initiative",
    goal = "Explore the problem, make explicit decisions, model the domain, and build an executable plan.",
    playbookId?: string,
  ): Promise<WorkspaceConfig> {
    await this.#beforeWrite();
    await mkdir(this.#initiativesDir(), { recursive: true });

    const existing = await this.listInitiatives();
    if (existing.length > 0) {
      const named = this.#namedInitiative.getStore();
      if (named !== undefined) return this.#readConfigFor(named);
      const activeId = await this.getOpenInitiativeId();
      const targetId = existing.some((i) => i.id === activeId)
        ? activeId
        : (existing[0]?.id ?? activeId);
      if (targetId !== activeId) {
        await this.setActiveInitiativeId(targetId);
      }
      return this.#readConfigFor(targetId);
    }

    const resolvedPlaybookId =
      playbookId ?? this.#bundles[0]?.manifest.id ?? "default";
    return this.createInitiative({
      title,
      goal,
      playbookId: resolvedPlaybookId,
    });
  }

  async createInitiative(input: {
    readonly title: string;
    readonly goal: string;
    readonly playbookId: string;
  }): Promise<WorkspaceConfig> {
    await this.#beforeWrite();
    await mkdir(this.#initiativesDir(), { recursive: true });
    const now = new Date().toISOString();
    const id = `ws-${crypto.randomUUID().slice(0, 8)}`;
    const playbooks = await this.#listAllPlaybooks();
    const playbook = resolvePlaybook(input.playbookId, playbooks);
    const orderedPhaseIds = [...playbook.phases]
      .sort((a, b) => a.order - b.order)
      .map((p) => p.id);
    const defaultEnabled = playbook.phases
      .filter((p) => p.defaultEnabled)
      .map((p) => p.id);
    const enabledPhases = normalizeEnabledPhases(
      defaultEnabled.length > 0 ? defaultEnabled : orderedPhaseIds.slice(0, 2),
      orderedPhaseIds,
      playbook.requiredPhases ?? [],
    );

    const config: WorkspaceConfig = {
      id,
      title: input.title,
      goal: input.goal,
      playbookId: playbook.id,
      playbookDataVersion: playbook.dataVersion ?? OLDEST_DATA_VERSION,
      enabledPhases,
      createdAt: now,
      updatedAt: now,
    };

    await mkdir(this.#pagesDir(id), { recursive: true });
    await this.#writeJson(
      join(this.#initiativeDir(id), "workspace.json"),
      config,
    );

    // Auto-scaffold templates from active Playbook for enabled phases
    const enabledSet = new Set(enabledPhases);
    for (const tpl of playbook.templates) {
      if (!tpl.autoScaffold || !enabledSet.has(tpl.defaultPhase)) continue;
      const page: PageDocument = {
        slug: tpl.defaultSlug,
        phase: tpl.defaultPhase,
        docType: tpl.id,
        order: tpl.defaultOrder,
        ...(tpl.defaultParentSlug ? { parentSlug: tpl.defaultParentSlug } : {}),
        title: tpl.defaultTitle,
        summary: tpl.defaultSummary,
        body: tpl.initialBody,
        updatedAt: now,
      };
      await Bun.write(
        join(this.#pagesDir(id), `${page.slug}.md`),
        formatMarkdownPage(page),
      );
    }

    await this.setActiveInitiativeId(id);
    return config;
  }

  async deleteInitiative(id: string): Promise<void> {
    await this.#beforeWrite();
    await rm(this.#initiativeDir(id), { recursive: true, force: true });
    await rm(this.#localInitiativeDir(id), { recursive: true, force: true });
    const inbox = await this.#allInboxes();
    await this.#writeJson(
      join(this.#localDir(), "inbox.json"),
      inbox.filter((e) => e.initiativeId !== id),
    );
    const signals = await this.listSignals();
    await this.saveSignals(signals.filter((s) => s.initiativeId !== id));
    const agents = await this.getExternalAgents();
    if (agents.some((a) => a.initiativeId === id)) {
      await this.saveExternalAgents(
        agents.filter((a) => a.initiativeId !== id),
      );
    }
    const remaining = await this.listInitiatives();
    if (remaining.length > 0) {
      const current = await this.getOpenInitiativeId();
      if (current === id && remaining[0]) {
        await this.setActiveInitiativeId(remaining[0].id);
      }
    }
  }

  async listInitiatives(): Promise<readonly InitiativeSummary[]> {
    const entries = await readdir(this.#initiativesDir()).catch(
      () => [] as string[],
    );
    const list: InitiativeSummary[] = [];
    for (const entry of entries) {
      const wsPath = join(this.#initiativeDir(entry), "workspace.json");
      const cfg = await this.#readJson<WorkspaceConfig | null>(wsPath, null);
      if (cfg) {
        list.push({
          id: cfg.id,
          title: cfg.title,
          goal: cfg.goal,
          playbookId: cfg.playbookId,
          createdAt: cfg.createdAt,
          updatedAt: cfg.updatedAt,
        });
      }
    }
    return list.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async runInInitiative<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const known = await this.listInitiatives();
    if (!known.some((i) => i.id === id)) {
      throw new Error(`Initiative "${id}" not found`);
    }
    return this.#namedInitiative.run(id, fn);
  }

  async getActiveInitiativeId(): Promise<string> {
    return this.#namedInitiative.getStore() ?? this.getOpenInitiativeId();
  }

  async getOpenInitiativeId(): Promise<string> {
    const state = await this.#readJson<WorkspaceIndexFile | null>(
      this.#localStatePath(),
      null,
    );
    if (state?.activeInitiativeId) return state.activeInitiativeId;
    const all = await this.listInitiatives();
    return all[0]?.id ?? "";
  }

  async setActiveInitiativeId(id: string): Promise<void> {
    await this.#ensureLocalGitignore();
    await this.#writeJson(this.#localStatePath(), { activeInitiativeId: id });
  }

  async #readConfigFor(id: string): Promise<WorkspaceConfig> {
    const wsPath = join(this.#initiativeDir(id), "workspace.json");
    const cfg = await this.#readJson<WorkspaceConfig | null>(wsPath, null);
    if (!cfg) {
      throw new Error(`Initiative "${id}" not found`);
    }
    return cfg;
  }

  async getConfig(): Promise<WorkspaceConfig> {
    const activeId = await this.getActiveInitiativeId();
    return this.#readConfigFor(activeId);
  }

  async saveConfig(config: WorkspaceConfig): Promise<void> {
    await this.#writeJson(
      join(this.#initiativeDir(config.id), "workspace.json"),
      config,
    );
  }

  /**
   * Unified `.atelier/extensions/<name>/` discovery for declarative playbooks (`playbook.yaml`)
   * and split templates (`templates/*.yaml`).
   */
  async listExtensionPlaybooks(): Promise<readonly Playbook[]> {
    const root = this.#extensionsDir();
    if (!existsSync(root) || !statSync(root).isDirectory()) return [];
    const entries = (await readdir(root).catch(() => [] as string[])).sort();
    const out: Playbook[] = [];

    for (const entry of entries) {
      if (entry.startsWith(".")) continue;
      const extDir = join(root, entry);
      if (!existsSync(extDir) || !statSync(extDir).isDirectory()) continue;

      const pbPath = join(extDir, "playbook.yaml");
      if (!(await Bun.file(pbPath).exists())) continue;
      const raw = await Bun.file(pbPath).text();
      const parsed = YAML.parse(raw) as Partial<Playbook> | null;
      if (!parsed || typeof parsed !== "object") continue;

      const splitTemplates = await this.#readTemplatesDir(
        join(extDir, "templates"),
      );
      const inlineTemplates = Array.isArray(parsed.templates)
        ? parsed.templates.map((t) => ({ ...t, source: "custom" as const }))
        : [];

      out.push({
        id: parsed.id ?? entry,
        name: parsed.name ?? entry,
        description: parsed.description ?? "",
        version: parsed.version ?? "1.0.0",
        ...(parsed.dataVersion ? { dataVersion: parsed.dataVersion } : {}),
        ...(parsed.upgrades ? { upgrades: parsed.upgrades } : {}),
        ...(parsed.earlierIds ? { earlierIds: parsed.earlierIds } : {}),
        ...(parsed.extendsPlaybookId
          ? { extendsPlaybookId: parsed.extendsPlaybookId }
          : {}),
        ...(parsed.requiredPhases
          ? { requiredPhases: parsed.requiredPhases }
          : {}),
        ...(parsed.highLeveragePhases
          ? { highLeveragePhases: parsed.highLeveragePhases }
          : {}),
        ...(parsed.templateDependencies
          ? { templateDependencies: parsed.templateDependencies }
          : {}),
        phases: Array.isArray(parsed.phases) ? parsed.phases : [],
        templates: [...inlineTemplates, ...splitTemplates],
        ...(parsed.sidebarViews ? { sidebarViews: parsed.sidebarViews } : {}),
        ...(parsed.alignment ? { alignment: parsed.alignment } : {}),
        ...(parsed.archive ? { archive: parsed.archive } : {}),
        ...(parsed.skillFragment
          ? { skillFragment: parsed.skillFragment }
          : {}),
        source: "custom",
      });
    }

    return out;
  }

  async #readTemplatesDir(dir: string): Promise<DocumentTemplate[]> {
    if (!existsSync(dir) || !statSync(dir).isDirectory()) return [];
    const files = (await readdir(dir).catch(() => [] as string[]))
      .filter((f) => f.endsWith(".yaml") || f.endsWith(".yml"))
      .sort();
    const out: DocumentTemplate[] = [];
    for (const f of files) {
      const raw = await Bun.file(join(dir, f)).text();
      const parsed = YAML.parse(raw) as Omit<DocumentTemplate, "source"> | null;
      if (parsed && typeof parsed.id === "string") {
        out.push({ ...parsed, source: "custom" });
      }
    }
    return out;
  }

  async listExtensionTemplatesByPlaybook(): Promise<
    Readonly<Record<string, readonly DocumentTemplate[]>>
  > {
    const extPlaybooks = await this.listExtensionPlaybooks();
    const map: Record<string, DocumentTemplate[]> = {};
    for (const pb of extPlaybooks) {
      const target = pb.extendsPlaybookId ?? pb.id;
      const list = map[target] ?? [];
      list.push(...pb.templates);
      map[target] = list;
    }
    return map;
  }

  async listPages(): Promise<readonly PageDocument[]> {
    const activeId = await this.getActiveInitiativeId();
    const config = await this.#readConfigFor(activeId);
    const defaultPhase = config.enabledPhases[0] ?? "default";
    const dir = this.#pagesDir(activeId);
    const files = (await readdir(dir).catch(() => [] as string[]))
      .filter((f) => f.endsWith(".md"))
      .sort();
    const pages: PageDocument[] = [];
    for (const f of files) {
      const raw = await Bun.file(join(dir, f)).text();
      const page = parseMarkdownPage(raw, f.replace(/\.md$/, ""), defaultPhase);
      pages.push({ ...page, revision: computePageRevision(page) });
    }
    return pages.sort(
      (a, b) => a.order - b.order || a.slug.localeCompare(b.slug),
    );
  }

  async savePage(page: PageDocument): Promise<void> {
    await this.#beforeWrite();
    const activeId = await this.getActiveInitiativeId();
    await mkdir(this.#pagesDir(activeId), { recursive: true });
    await writeFileAtomic(
      join(this.#pagesDir(activeId), `${page.slug}.md`),
      formatMarkdownPage(page),
    );
  }

  async deletePage(slug: string): Promise<void> {
    await this.#beforeWrite();
    const activeId = await this.getActiveInitiativeId();
    await unlink(join(this.#pagesDir(activeId), `${slug}.md`)).catch(() => {});
  }

  async listCollectionNames(): Promise<readonly string[]> {
    const activeId = await this.getActiveInitiativeId();
    const root = this.#recordsRootDir(activeId);
    if (!existsSync(root) || !statSync(root).isDirectory()) return [];
    const entries = (await readdir(root).catch(() => [] as string[])).sort();
    return entries.filter((e) => {
      const p = join(root, e);
      return existsSync(p) && statSync(p).isDirectory();
    });
  }

  async listRecords(collection: string): Promise<readonly CollectionRecord[]> {
    const activeId = await this.getActiveInitiativeId();
    const dir = this.#collectionDir(activeId, collection);
    const files = (await readdir(dir).catch(() => [] as string[]))
      .filter((f) => f.endsWith(".json"))
      .sort();
    const out: CollectionRecord[] = [];
    for (const f of files) {
      const rec = await this.#readJson<CollectionRecord | null>(
        join(dir, f),
        null,
      );
      if (rec) out.push({ ...rec, revision: computeRecordRevision(rec) });
    }
    return out;
  }

  async getRecord(
    collection: string,
    id: string,
  ): Promise<CollectionRecord | null> {
    const activeId = await this.getActiveInitiativeId();
    const path = join(
      this.#collectionDir(activeId, collection),
      safeRecordFilename(id),
    );
    const parsed = await this.#readJson<CollectionRecord | null>(path, null);
    return parsed
      ? { ...parsed, revision: computeRecordRevision(parsed) }
      : null;
  }

  async saveRecord(
    collection: string,
    record: CollectionRecord,
  ): Promise<void> {
    const activeId = await this.getActiveInitiativeId();
    const dir = this.#collectionDir(activeId, collection);
    await mkdir(dir, { recursive: true });
    const { revision: _derived, ...stored } = record;
    await this.#writeJson(join(dir, safeRecordFilename(record.id)), {
      ...stored,
      collection,
    });
  }

  async deleteRecord(collection: string, id: string): Promise<void> {
    await this.#beforeWrite();
    const activeId = await this.getActiveInitiativeId();
    const path = join(
      this.#collectionDir(activeId, collection),
      safeRecordFilename(id),
    );
    await unlink(path).catch(() => {});
  }

  async listComments(): Promise<readonly Comment[]> {
    const activeId = await this.getActiveInitiativeId();
    const items = await this.#readRecordDir<Comment>(
      this.#commentsDir(activeId),
    );
    return items.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async getComment(id: string): Promise<Comment | null> {
    const activeId = await this.getActiveInitiativeId();
    return this.#readJson<Comment | null>(
      join(this.#commentsDir(activeId), safeRecordFilename(id)),
      null,
    );
  }

  async saveComment(comment: Comment): Promise<void> {
    const activeId = await this.getActiveInitiativeId();
    await this.#writeJson(
      join(this.#commentsDir(activeId), safeRecordFilename(comment.id)),
      comment,
    );
  }

  async deleteComment(id: string): Promise<void> {
    await this.#beforeWrite();
    const activeId = await this.getActiveInitiativeId();
    await unlink(
      join(this.#commentsDir(activeId), safeRecordFilename(id)),
    ).catch(() => {});
  }

  /** The inbox of this initiative. All of them are in one file. */
  async listInbox(): Promise<readonly InboxEntry[]> {
    const here = await this.getActiveInitiativeId();
    return (await this.#allInboxes()).filter(
      (e) => (e.initiativeId ?? here) === here,
    );
  }

  /** Replaces the inbox of this initiative, and leaves those of others as they are. */
  async saveInbox(entries: readonly InboxEntry[]): Promise<void> {
    const here = await this.getActiveInitiativeId();
    const others = (await this.#allInboxes()).filter(
      (e) => (e.initiativeId ?? here) !== here,
    );
    await this.#writeJson(join(this.#localDir(), "inbox.json"), [
      ...entries,
      ...others,
    ]);
  }

  async #allInboxes(): Promise<readonly InboxEntry[]> {
    await this.#ensureLocalGitignore();
    return this.#readJson<InboxEntry[]>(
      join(this.#localDir(), "inbox.json"),
      [],
    );
  }

  async listSignals(): Promise<readonly Signal[]> {
    await this.#ensureLocalGitignore();
    return this.#readJson<Signal[]>(join(this.#localDir(), "signals.json"), []);
  }

  async saveSignals(signals: readonly Signal[]): Promise<void> {
    await this.#ensureLocalGitignore();
    await this.#writeJson(join(this.#localDir(), "signals.json"), signals);
  }

  async getActiveAgents(): Promise<Readonly<Record<string, ActiveAgents>>> {
    return this.#readJson(this.#agentsPath("active.json"), {});
  }

  async saveActiveAgents(
    active: Readonly<Record<string, ActiveAgents>>,
  ): Promise<void> {
    await this.#writeJson(this.#agentsPath("active.json"), active);
  }

  async getExternalAgents(): Promise<readonly ExternalAgent[]> {
    return this.#readJson(this.#agentsPath("external.json"), []);
  }

  async saveExternalAgents(agents: readonly ExternalAgent[]): Promise<void> {
    await this.#writeJson(this.#agentsPath("external.json"), agents);
  }

  /** Each role has its own file, so changes to two roles do not conflict in Git. */
  async #sharedRoleSettingsDir(): Promise<string> {
    return join(
      this.#initiativeDir(await this.getActiveInitiativeId()),
      "roles",
    );
  }

  async getSharedRoleSettings(): Promise<
    Readonly<Record<string, Partial<RoleSettings>>>
  > {
    const dir = await this.#sharedRoleSettingsDir();
    const names = existsSync(dir) ? await readdir(dir) : [];
    const settings: Record<string, Partial<RoleSettings>> = {};
    for (const name of names) {
      if (!name.endsWith(".json")) continue;
      settings[name.slice(0, -5)] = readSharedSettings(
        await this.#readJsonOr(join(dir, name), {}),
      );
    }
    return settings;
  }

  async saveSharedRoleSettings(
    roleId: string,
    settings: Partial<RoleSettings>,
  ): Promise<void> {
    const path = join(await this.#sharedRoleSettingsDir(), `${roleId}.json`);
    // Keep what a newer version saved and this one does not know.
    const before = await this.#readJsonOr<object>(path, {});
    await this.#writeJson(path, { ...before, ...settings });
  }

  async getPersonalRoleSettings(): Promise<
    Readonly<Record<string, PersonalSettings>>
  > {
    const all = await this.#readPersonal();
    const own = all[await this.getActiveInitiativeId()] ?? {};
    return Object.fromEntries(
      Object.entries(own).map(([id, data]) => [id, readPersonalSettings(data)]),
    );
  }

  async savePersonalRoleSettings(
    roleId: string,
    settings: PersonalSettings,
  ): Promise<void> {
    const id = await this.getActiveInitiativeId();
    const all = await this.#readPersonal();
    await this.#writeJson(this.#agentsPath("personal.json"), {
      ...all,
      [id]: { ...all[id], [roleId]: settings },
    });
  }

  #readPersonal(): Promise<Record<string, Record<string, unknown>>> {
    return this.#readJsonOr(this.#agentsPath("personal.json"), {});
  }

  async getKnownTools(): Promise<KnownTools> {
    return this.#readJsonOr(this.#agentsPath("known-tools.json"), {
      skills: [],
      mcpTools: {},
    });
  }

  async saveKnownTools(known: KnownTools): Promise<void> {
    await this.#writeJson(this.#agentsPath("known-tools.json"), known);
  }

  /** Like `#readJson`, but a file that somebody broke counts as empty. */
  async #readJsonOr<T>(path: string, fallback: T): Promise<T> {
    try {
      return await this.#readJson(path, fallback);
    } catch {
      console.error(`[atelier] ${path} is not valid JSON, so it is ignored.`);
      return fallback;
    }
  }

  /** Live updates ignore this folder, because the entry of running agents changes often. */
  #agentsPath(name: string): string {
    return join(this.#localDir(), "agents", name);
  }

  async getDependencyBaseline(): Promise<DependencyBaseline> {
    const activeId = await this.getActiveInitiativeId();
    await this.#ensureLocalGitignore();
    return this.#readJson<DependencyBaseline>(
      join(this.#localInitiativeDir(activeId), "dependencies.json"),
      emptyDependencyBaseline(),
    );
  }

  async saveDependencyBaseline(baseline: DependencyBaseline): Promise<void> {
    const activeId = await this.getActiveInitiativeId();
    await this.#ensureLocalGitignore();
    await this.#writeJson(
      join(this.#localInitiativeDir(activeId), "dependencies.json"),
      baseline,
    );
  }

  async getImpactReport(): Promise<ImpactReportDocument | null> {
    const activeId = await this.getActiveInitiativeId();
    const meta = await this.#readJson<{
      readonly summary: string;
      readonly overallVerdict?: ImpactReportDocument["overallVerdict"];
      readonly updatedAt: string;
    } | null>(join(this.#impactDir(activeId), "meta.json"), null);
    if (!meta) return null;
    const recordedMeasures = await this.#readRecordDir<
      ImpactReportDocument["recordedMeasures"][number]
    >(this.#impactMeasuresDir(activeId));
    return {
      summary: meta.summary,
      ...(meta.overallVerdict ? { overallVerdict: meta.overallVerdict } : {}),
      recordedMeasures,
      updatedAt: meta.updatedAt,
    };
  }

  async #saveImpactReportFor(
    id: string,
    doc: ImpactReportDocument,
  ): Promise<void> {
    await mkdir(this.#impactDir(id), { recursive: true });
    await this.#writeJson(join(this.#impactDir(id), "meta.json"), {
      summary: doc.summary,
      ...(doc.overallVerdict ? { overallVerdict: doc.overallVerdict } : {}),
      updatedAt: doc.updatedAt,
    });
    await this.#writeRecordDir(
      this.#impactMeasuresDir(id),
      doc.recordedMeasures,
    );
  }

  async saveImpactReport(doc: ImpactReportDocument): Promise<void> {
    const activeId = await this.getActiveInitiativeId();
    await this.#saveImpactReportFor(activeId, doc);
  }

  async listIterations(): Promise<readonly ArchivedIteration[]> {
    const activeId = await this.getActiveInitiativeId();
    const raw = await this.#readRecordDir<ArchivedIteration>(
      this.#iterationsDir(activeId),
    );
    return raw.sort((a, b) => a.number - b.number);
  }

  async saveIteration(iteration: ArchivedIteration): Promise<void> {
    const activeId = await this.getActiveInitiativeId();
    await mkdir(this.#iterationsDir(activeId), { recursive: true });
    await this.#writeJson(
      join(this.#iterationsDir(activeId), safeRecordFilename(iteration.id)),
      iteration,
    );
  }

  async getSnapshot(): Promise<WorkspaceSnapshot> {
    await this.checkVersions();
    const activeInitiativeId = await this.getActiveInitiativeId();
    const openInitiativeId = await this.getOpenInitiativeId();
    const [
      initiatives,
      config,
      playbooks,
      pages,
      comments,
      inbox,
      signals,
      baseline,
      storedImpact,
      iterations,
      diskCollections,
    ] = await Promise.all([
      this.listInitiatives(),
      this.getConfig(),
      this.#listAllPlaybooks(),
      this.listPages(),
      this.listComments(),
      this.listInbox(),
      this.listSignals(),
      this.getDependencyBaseline(),
      this.getImpactReport(),
      this.listIterations(),
      this.listCollectionNames(),
    ]);

    const playbook = resolvePlaybook(config.playbookId, playbooks);
    const activeBundle = this.#bundles.find(
      (b) => b.manifest.id === playbook.id,
    );
    const collectionSpecs = activeBundle?.collections ?? [];

    const allCollectionIds = new Set<string>([
      ...collectionSpecs.map((c) => c.id),
      ...diskCollections,
    ]);
    const recordsMap: Record<string, readonly CollectionRecord[]> = {};
    for (const colId of allCollectionIds) {
      recordsMap[colId] = await this.listRecords(colId);
    }

    const alignmentPolicy = activeBundle?.alignment ?? playbook.alignment;
    const drift = evaluateDependencyDrift(
      {
        pages,
        records: recordsMap,
        collections: collectionSpecs,
        templates: playbook.templates,
        playbook,
        ...(alignmentPolicy ? { alignmentPolicy } : {}),
      },
      baseline,
    );

    const recordedMeasuresCount = (storedImpact?.recordedMeasures ?? []).filter(
      (m) => m.observed.trim().length > 0,
    ).length;

    const iterationStates = deriveIterationStates({
      pages,
      drift,
      records: recordsMap,
      recordedMeasuresCount,
      playbook,
      ...(alignmentPolicy ? { alignmentPolicy } : {}),
    });

    const impactReport = evaluateImpactReport({
      pages,
      comments,
      signals,
      drift,
      stored: storedImpact,
      playbook,
    });

    const validation = evaluateWorkspaceValidation({
      ...missingPlaybook(config, playbook),
      pages,
      templates: playbook.templates,
      playbook,
      records: recordsMap,
      collections: collectionSpecs,
      comments,
      iterations,
      ...(activeBundle?.validators
        ? { extraValidators: activeBundle.validators }
        : {}),
      roles: roleCatalogOf(this.#bundles, playbook.id),
    });

    const collectionsMeta = collectionSpecs.map((spec) => ({
      id: spec.id,
      label: spec.label,
      cardinality: spec.cardinality,
      ...(spec.phase ? { phase: spec.phase } : {}),
      count: (recordsMap[spec.id] ?? []).length,
    }));

    return {
      config,
      activeInitiativeId,
      openInitiativeId,
      initiatives,
      playbooks,
      playbook,
      templates: playbook.templates,
      pages,
      records: recordsMap,
      collections: collectionsMeta,
      comments,
      inbox,
      signals,
      drift,
      iterationStates,
      iterations,
      impactReport,
      validation,
    };
  }
}
