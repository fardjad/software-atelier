import { mkdir, readdir, rename, rm, unlink } from "node:fs/promises";
import { join } from "node:path";
import YAML from "yaml";
import type {
  WorkspaceRepository,
  WorkspaceSnapshot,
} from "../../application/ports/workspace-repository.ts";
import {
  type BuildReport,
  type Comment,
  DEFAULT_ENABLED_PHASES,
  type Decision,
  type DependencyBaseline,
  type Diagram,
  type DiscoverySource,
  type ArchivedIteration,
  deriveIterationStates,
  type DocumentTemplate,
  type DocumentType,
  type ExecutablePlan,
  emptyDependencyBaseline,
  evaluateDependencyDrift,
  evaluateImpactReport,
  evaluateWorkspaceValidation,
  type GlossaryTerm,
  type ImpactReportDocument,
  type InboxEntry,
  type InitiativeSummary,
  mergeDocumentTemplates,
  mergePlaybooks,
  type PageDocument,
  type PhaseId,
  type Playbook,
  type Question,
  resolvePlaybook,
  type Signal,
  type WorkspaceConfig,
} from "../../model/index.ts";
import {
  BUILTIN_PLAYBOOKS,
  DEFAULT_DOCUMENT_TEMPLATES,
  DEFAULT_HYPERAGENTIC_PLAYBOOK,
  DEFAULT_PLAYBOOK_ID,
} from "../../playbooks/index.ts";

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

function parseMarkdownPage(raw: string, fallbackSlug: string): PageDocument {
  const match = raw.match(/^---\n([\s\S]*?)\n---\n*([\s\S]*)$/);
  if (!match) {
    return {
      slug: fallbackSlug,
      phase: "discover",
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
    phase: (meta.phase as PhaseId | undefined) ?? "discover",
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

const LEGACY_ENTRIES = [
  "workspace.json",
  "pages",
  "sources.json",
  "decisions.json",
  "glossary.json",
  "diagrams.json",
  "questions.json",
  "comments.json",
  "inbox.json",
  "plan.json",
  "report.json",
] as const;

function makeSampleDiagram(now: string): Diagram {
  return {
    id: "diag-context",
    phase: "model",
    title: "System Context (Sample)",
    description:
      "Click any region, node, or edge to attach a targeted comment.",
    kind: "svg-declarative",
    svgSpec: {
      viewBox: { width: 760, height: 320 },
      regions: [
        {
          id: "reg-core",
          label: "System Boundary",
          x: 240,
          y: 30,
          width: 280,
          height: 240,
          tone: "accent",
        },
      ],
      nodes: [
        {
          id: "node-actor",
          label: "User / Client",
          subtitle: "Requests & feedback",
          x: 30,
          y: 110,
          width: 150,
          height: 72,
          tone: "neutral",
        },
        {
          id: "node-usecase",
          label: "Core Workflows",
          subtitle: "Entrypoints & orchestration",
          x: 280,
          y: 75,
          width: 200,
          height: 64,
          tone: "accent",
        },
        {
          id: "node-domain",
          label: "Core Rules & State",
          subtitle: "Invariants & data",
          x: 280,
          y: 175,
          width: 200,
          height: 64,
          tone: "success",
        },
        {
          id: "node-adapter",
          label: "External Systems",
          subtitle: "Storage & integrations",
          x: 575,
          y: 110,
          width: 160,
          height: 72,
          tone: "warning",
        },
      ],
      edges: [
        {
          id: "edge-1",
          from: "node-actor",
          to: "node-usecase",
          label: "invokes",
        },
        {
          id: "edge-2",
          from: "node-usecase",
          to: "node-domain",
          label: "validates",
        },
        {
          id: "edge-3",
          from: "node-usecase",
          to: "node-adapter",
          label: "integrates",
          dashed: true,
        },
      ],
    },
    updatedAt: now,
  };
}

export class FilesystemWorkspaceRepository implements WorkspaceRepository {
  readonly #rootDir: string;

  constructor(rootDir: string) {
    this.#rootDir = rootDir;
  }

  get rootDir(): string {
    return this.#rootDir;
  }

  #initiativesRoot(): string {
    return join(this.#rootDir, "initiatives");
  }

  #initiativeDir(id: string): string {
    const safeId = id.replace(/[^a-zA-Z0-9._-]/g, "-");
    return join(this.#initiativesRoot(), safeId);
  }

  #localStatePath(): string {
    return join(this.#localDir(), "state.json");
  }

  async #readActiveInitiativeIdFromDisk(): Promise<string | undefined> {
    const localStateFile = Bun.file(this.#localStatePath());
    if (await localStateFile.exists()) {
      const state = (await localStateFile.json()) as Partial<WorkspaceIndexFile>;
      if (state.activeInitiativeId) return state.activeInitiativeId;
    }
    const legacyIndexFile = Bun.file(join(this.#rootDir, "index.json"));
    if (await legacyIndexFile.exists()) {
      const idx = (await legacyIndexFile.json()) as Partial<WorkspaceIndexFile>;
      if (idx.activeInitiativeId) return idx.activeInitiativeId;
    }
    return undefined;
  }

  async #writeActiveInitiativeIdToLocal(id: string): Promise<void> {
    await this.#ensureLocalGitignore();
    await this.#writeJsonInDir(this.#localDir(), "state.json", {
      activeInitiativeId: id,
    } satisfies WorkspaceIndexFile);
    // Auto-migrate: remove superseded legacy .atelier/index.json on write
    const legacyIndexPath = join(this.#rootDir, "index.json");
    if (await Bun.file(legacyIndexPath).exists()) {
      await unlink(legacyIndexPath).catch(() => {});
    }
  }

  async #migrateLegacyIfNeeded(): Promise<void> {
    const legacyConfigFile = Bun.file(join(this.#rootDir, "workspace.json"));
    const existingActive = await this.#readActiveInitiativeIdFromDisk();
    if (!(await legacyConfigFile.exists()) || existingActive) {
      return;
    }

    const rawConfig =
      (await legacyConfigFile.json()) as Partial<WorkspaceConfig>;
    const initId = rawConfig.id ?? `init-${crypto.randomUUID().slice(0, 8)}`;
    const destDir = this.#initiativeDir(initId);
    await mkdir(destDir, { recursive: true });

    for (const entry of LEGACY_ENTRIES) {
      const src = join(this.#rootDir, entry);
      const dst = join(destDir, entry);
      try {
        await rename(src, dst);
      } catch {
        // Entry may not exist; skip cleanly.
      }
    }

    const migratedConfig: WorkspaceConfig = {
      id: initId,
      title: rawConfig.title ?? "Atelier Initiative",
      goal:
        rawConfig.goal ??
        "Understand the problem, model the domain, and produce an executable plan.",
      playbookId: rawConfig.playbookId ?? DEFAULT_PLAYBOOK_ID,
      enabledPhases: rawConfig.enabledPhases ?? [...DEFAULT_ENABLED_PHASES],
      createdAt: rawConfig.createdAt ?? new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    await Bun.write(
      join(destDir, "workspace.json"),
      `${JSON.stringify(migratedConfig, null, 2)}\n`,
    );
    await this.#writeActiveInitiativeIdToLocal(initId);
  }

  async #resolveActiveDir(): Promise<{ id: string; dir: string }> {
    await this.#migrateLegacyIfNeeded();
    const activeId = await this.#readActiveInitiativeIdFromDisk();
    if (activeId) {
      const dir = this.#initiativeDir(activeId);
      if (await Bun.file(join(dir, "workspace.json")).exists()) {
        return { id: activeId, dir };
      }
    }
    const existing = await this.listInitiatives();
    if (existing[0]) {
      await this.setActiveInitiativeId(existing[0].id);
      return { id: existing[0].id, dir: this.#initiativeDir(existing[0].id) };
    }
    const created = await this.createInitiative({
      title: "Atelier Workspace",
      goal: "Understand the problem, model the domain, and produce an executable plan.",
      playbookId: DEFAULT_PLAYBOOK_ID,
    });
    return { id: created.id, dir: this.#initiativeDir(created.id) };
  }

  async ensureInitialized(
    title?: string,
    goal?: string,
    playbookId?: string,
  ): Promise<WorkspaceConfig> {
    await mkdir(this.#rootDir, { recursive: true });
    await this.#migrateLegacyIfNeeded();
    const activeId = await this.#readActiveInitiativeIdFromDisk();
    const existing = activeId ? [] : await this.listInitiatives();
    if (activeId || existing.length > 0) {
      const { dir } = await this.#resolveActiveDir();
      const raw = (await Bun.file(
        join(dir, "workspace.json"),
      ).json()) as Partial<WorkspaceConfig>;
      return {
        id: raw.id ?? "init-default",
        title: raw.title ?? "Atelier Workspace",
        goal: raw.goal ?? "",
        playbookId: raw.playbookId ?? DEFAULT_PLAYBOOK_ID,
        enabledPhases: raw.enabledPhases ?? [...DEFAULT_ENABLED_PHASES],
        createdAt: raw.createdAt ?? new Date().toISOString(),
        updatedAt: raw.updatedAt ?? new Date().toISOString(),
      };
    }

    return this.createInitiative({
      title: title ?? "Atelier Workspace",
      goal:
        goal ??
        "Understand the problem, model the domain, and produce an executable plan.",
      playbookId: playbookId ?? DEFAULT_PLAYBOOK_ID,
    });
  }

  async listInitiatives(): Promise<readonly InitiativeSummary[]> {
    await this.#migrateLegacyIfNeeded();
    const root = this.#initiativesRoot();
    await mkdir(root, { recursive: true });
    const entries = await readdir(root, { withFileTypes: true });
    const items: InitiativeSummary[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const cfgFile = Bun.file(join(root, entry.name, "workspace.json"));
      if (!(await cfgFile.exists())) continue;
      const cfg = (await cfgFile.json()) as Partial<WorkspaceConfig>;
      items.push({
        id: cfg.id ?? entry.name,
        title: cfg.title ?? entry.name,
        goal: cfg.goal ?? "",
        playbookId: cfg.playbookId ?? DEFAULT_PLAYBOOK_ID,
        createdAt: cfg.createdAt ?? new Date().toISOString(),
        updatedAt: cfg.updatedAt ?? new Date().toISOString(),
      });
    }
    return items.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async getActiveInitiativeId(): Promise<string> {
    const { id } = await this.#resolveActiveDir();
    return id;
  }

  async setActiveInitiativeId(id: string): Promise<void> {
    const dir = this.#initiativeDir(id);
    if (!(await Bun.file(join(dir, "workspace.json")).exists())) {
      throw new Error(`Initiative not found: ${id}`);
    }
    await this.#writeActiveInitiativeIdToLocal(id);
  }

  async createInitiative(input: {
    readonly title: string;
    readonly goal: string;
    readonly playbookId: string;
  }): Promise<WorkspaceConfig> {
    await mkdir(this.#initiativesRoot(), { recursive: true });
    const [customPlaybooks, customTemplates] = await Promise.all([
      this.listCustomPlaybooks(),
      this.listCustomTemplates(),
    ]);
    const playbooks = mergePlaybooks(
      BUILTIN_PLAYBOOKS,
      customPlaybooks,
      customTemplates,
    );
    const playbook = resolvePlaybook(
      input.playbookId,
      playbooks,
      DEFAULT_HYPERAGENTIC_PLAYBOOK,
    );

    const slugPart = input.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 28);
    const id = `init-${slugPart || "work"}-${crypto.randomUUID().slice(0, 6)}`;
    const dir = this.#initiativeDir(id);
    await mkdir(join(dir, "pages"), { recursive: true });

    const now = new Date().toISOString();
    const enabledPhases = playbook.phases
      .filter((p) => p.defaultEnabled)
      .map((p) => p.id);
    const config: WorkspaceConfig = {
      id,
      title: input.title,
      goal: input.goal,
      playbookId: playbook.id,
      enabledPhases:
        enabledPhases.length > 0 ? enabledPhases : [...DEFAULT_ENABLED_PHASES],
      createdAt: now,
      updatedAt: now,
    };

    await Bun.write(
      join(dir, "workspace.json"),
      `${JSON.stringify(config, null, 2)}\n`,
    );
    await this.#writeActiveInitiativeIdToLocal(id);

    // Scaffold auto-scaffold documents from the chosen Playbook
    for (const tpl of playbook.templates) {
      if (!tpl.autoScaffold) continue;
      const page: PageDocument = {
        slug: tpl.defaultSlug,
        phase: tpl.defaultPhase,
        docType: tpl.id,
        order: tpl.defaultOrder,
        title: tpl.defaultTitle,
        summary: tpl.defaultSummary,
        ...(tpl.guidance ? { guidance: tpl.guidance } : {}),
        body: tpl.initialBody,
        updatedAt: now,
      };
      const safeSlug = page.slug.replace(/[^a-zA-Z0-9._-]/g, "-");
      await Bun.write(
        join(dir, "pages", `${safeSlug}.md`),
        formatMarkdownPage(page),
      );
    }

    await this.#writeRecordDirIn(
      dir,
      "diagrams",
      "diagrams.json",
      [makeSampleDiagram(now)],
    );

    return config;
  }

  async deleteInitiative(id: string): Promise<void> {
    const all = await this.listInitiatives();
    if (all.length <= 1) {
      throw new Error("Cannot delete the last remaining initiative.");
    }
    const dir = this.#initiativeDir(id);
    await rm(dir, { recursive: true, force: true });
    await rm(join(this.#localDir(), "initiatives", id), {
      recursive: true,
      force: true,
    }).catch(() => {});
    const remaining = await this.listInitiatives();
    const current = await this.#readActiveInitiativeIdFromDisk();
    if (current === id && remaining[0]) {
      await this.setActiveInitiativeId(remaining[0].id);
    }
  }

  async listCustomPlaybooks(): Promise<readonly Playbook[]> {
    const dir = join(this.#rootDir, "playbooks");
    await mkdir(dir, { recursive: true });
    const entries = await readdir(dir);
    const files = entries
      .filter(
        (f) => f.endsWith(".yaml") || f.endsWith(".yml") || f.endsWith(".json"),
      )
      .sort();
    const loaded: Playbook[] = [];
    for (const filename of files) {
      const raw = await Bun.file(join(dir, filename)).text();
      const parsed = (
        filename.endsWith(".json") ? JSON.parse(raw) : YAML.parse(raw)
      ) as Partial<Playbook> | null;
      if (!parsed || typeof parsed !== "object") continue;
      const fallbackId = filename.replace(/\.(yaml|yml|json)$/, "");
      const id = (parsed.id ?? fallbackId).trim();
      if (!id) continue;
      loaded.push({
        id,
        name: parsed.name ?? id,
        description: parsed.description ?? "",
        version: parsed.version ?? "1.0.0",
        planCompiler:
          parsed.planCompiler ?? DEFAULT_HYPERAGENTIC_PLAYBOOK.planCompiler,
        phases:
          Array.isArray(parsed.phases) && parsed.phases.length > 0
            ? parsed.phases
            : DEFAULT_HYPERAGENTIC_PLAYBOOK.phases,
        templates:
          Array.isArray(parsed.templates) && parsed.templates.length > 0
            ? parsed.templates
            : DEFAULT_DOCUMENT_TEMPLATES,
        source: "custom",
      });
    }
    return loaded;
  }

  async saveCustomPlaybook(playbook: Playbook): Promise<void> {
    const dir = join(this.#rootDir, "playbooks");
    await mkdir(dir, { recursive: true });
    const safeId = playbook.id.replace(/[^a-zA-Z0-9._-]/g, "-");
    const { source: _source, ...serializable } = playbook;
    await Bun.write(join(dir, `${safeId}.yaml`), YAML.stringify(serializable));
  }

  async deleteCustomPlaybook(id: string): Promise<void> {
    const dir = join(this.#rootDir, "playbooks");
    const safeId = id.replace(/[^a-zA-Z0-9._-]/g, "-");
    for (const ext of [".yaml", ".yml", ".json"]) {
      const path = join(dir, `${safeId}${ext}`);
      if (await Bun.file(path).exists()) {
        await unlink(path);
      }
    }
  }

  async getSnapshot(): Promise<WorkspaceSnapshot> {
    const config = await this.ensureInitialized();
    const [
      initiatives,
      customPlaybooks,
      customTemplates,
      pages,
      sources,
      decisions,
      glossary,
      diagrams,
      questions,
      comments,
      inbox,
      signals,
      plan,
      report,
      baseline,
      storedImpactReport,
      iterations,
    ] = await Promise.all([
      this.listInitiatives(),
      this.listCustomPlaybooks(),
      this.listCustomTemplates(),
      this.listPages(),
      this.listSources(),
      this.listDecisions(),
      this.listGlossary(),
      this.listDiagrams(),
      this.listQuestions(),
      this.listComments(),
      this.listInbox(),
      this.listSignals(),
      this.getPlan(),
      this.getReport(),
      this.getDependencyBaseline(),
      this.getImpactReport(),
      this.listIterations(),
    ]);

    const playbooks = mergePlaybooks(
      BUILTIN_PLAYBOOKS,
      customPlaybooks,
      customTemplates,
    );
    const playbook = resolvePlaybook(
      config.playbookId,
      playbooks,
      DEFAULT_HYPERAGENTIC_PLAYBOOK,
    );
    const drift = evaluateDependencyDrift(
      {
        pages,
        sources,
        decisions,
        glossary,
        diagrams,
        plan,
        report,
        templates: playbook.templates,
      },
      baseline,
    );
    const impactReport = evaluateImpactReport({
      pages,
      decisions,
      comments,
      signals,
      questions,
      plan,
      report,
      drift,
      stored: storedImpactReport,
    });
    const iterationStates = deriveIterationStates({
      pages,
      drift,
      plan,
      report,
      impactReport: storedImpactReport,
    });
    const validation = evaluateWorkspaceValidation({
      pages,
      diagrams,
      templates: playbook.templates,
      decisions,
    });

    return {
      config,
      activeInitiativeId: config.id,
      initiatives,
      playbooks,
      playbook,
      templates: playbook.templates,
      pages,
      sources,
      decisions,
      glossary,
      diagrams,
      questions,
      comments,
      inbox,
      signals,
      plan,
      report,
      drift,
      iterationStates,
      iterations,
      impactReport,
      validation,
    };
  }

  async getConfig(): Promise<WorkspaceConfig> {
    return this.ensureInitialized();
  }

  async saveConfig(config: WorkspaceConfig): Promise<void> {
    const { dir } = await this.#resolveActiveDir();
    await this.#writeJsonInDir(dir, "workspace.json", config);
  }

  async listCustomTemplates(): Promise<readonly DocumentTemplate[]> {
    const dir = join(this.#rootDir, "templates");
    await mkdir(dir, { recursive: true });
    const entries = await readdir(dir);
    const files = entries
      .filter(
        (f) => f.endsWith(".yaml") || f.endsWith(".yml") || f.endsWith(".json"),
      )
      .sort();
    const loaded: DocumentTemplate[] = [];
    for (const filename of files) {
      const raw = await Bun.file(join(dir, filename)).text();
      const parsed = (
        filename.endsWith(".json") ? JSON.parse(raw) : YAML.parse(raw)
      ) as Partial<DocumentTemplate> | null;
      if (!parsed || typeof parsed !== "object") continue;
      const fallbackId = filename.replace(/\.(yaml|yml|json)$/, "");
      const id = (parsed.id ?? fallbackId).trim();
      if (!id) continue;
      const fallback = DEFAULT_DOCUMENT_TEMPLATES.find((t) => t.id === id);
      loaded.push({
        id,
        label: parsed.label ?? fallback?.label ?? id,
        description: parsed.description ?? fallback?.description ?? "",
        defaultPhase:
          (parsed.defaultPhase as PhaseId | undefined) ??
          fallback?.defaultPhase ??
          "discover",
        defaultSlug: parsed.defaultSlug ?? fallback?.defaultSlug ?? id,
        defaultOrder:
          typeof parsed.defaultOrder === "number"
            ? parsed.defaultOrder
            : (fallback?.defaultOrder ?? 90),
        defaultTitle:
          parsed.defaultTitle ?? fallback?.defaultTitle ?? parsed.label ?? id,
        defaultSummary: parsed.defaultSummary ?? fallback?.defaultSummary ?? "",
        guidance: parsed.guidance ?? fallback?.guidance ?? "",
        initialBody:
          parsed.initialBody ?? fallback?.initialBody ?? "## Overview\n\n",
        autoScaffold: parsed.autoScaffold ?? fallback?.autoScaffold ?? false,
        ...(parsed.phaseFlow
          ? { phaseFlow: parsed.phaseFlow }
          : fallback?.phaseFlow
            ? { phaseFlow: fallback.phaseFlow }
            : {}),
        blocks:
          Array.isArray(parsed.blocks) && parsed.blocks.length > 0
            ? parsed.blocks
            : (fallback?.blocks ?? ["guidance-banner", "markdown-sections"]),
        actions: Array.isArray(parsed.actions)
          ? parsed.actions
          : (fallback?.actions ?? []),
        capabilities: {
          editableMarkdown:
            parsed.capabilities?.editableMarkdown ??
            fallback?.capabilities.editableMarkdown ??
            true,
          sectionComments:
            parsed.capabilities?.sectionComments ??
            fallback?.capabilities.sectionComments ??
            true,
        },
        source: "custom",
      });
    }
    return loaded;
  }

  async saveCustomTemplate(template: DocumentTemplate): Promise<void> {
    const dir = join(this.#rootDir, "templates");
    await mkdir(dir, { recursive: true });
    const safeId = template.id.replace(/[^a-zA-Z0-9._-]/g, "-");
    const { source: _source, ...serializable } = template;
    await Bun.write(join(dir, `${safeId}.yaml`), YAML.stringify(serializable));
  }

  async deleteCustomTemplate(id: string): Promise<void> {
    const dir = join(this.#rootDir, "templates");
    const safeId = id.replace(/[^a-zA-Z0-9._-]/g, "-");
    for (const ext of [".yaml", ".yml", ".json"]) {
      const path = join(dir, `${safeId}${ext}`);
      if (await Bun.file(path).exists()) {
        await unlink(path);
      }
    }
  }

  async listPages(): Promise<readonly PageDocument[]> {
    const { dir } = await this.#resolveActiveDir();
    const pagesDir = join(dir, "pages");
    await mkdir(pagesDir, { recursive: true });
    const entries = await readdir(pagesDir);
    const mdFiles = entries.filter((f) => f.endsWith(".md")).sort();
    const pages = await Promise.all(
      mdFiles.map(async (filename) => {
        const raw = await Bun.file(join(pagesDir, filename)).text();
        return parseMarkdownPage(raw, filename.replace(/\.md$/, ""));
      }),
    );
    return pages.sort(
      (a, b) => a.order - b.order || a.slug.localeCompare(b.slug),
    );
  }

  async savePage(page: PageDocument): Promise<void> {
    const { dir } = await this.#resolveActiveDir();
    const pagesDir = join(dir, "pages");
    await mkdir(pagesDir, { recursive: true });
    const safeSlug = page.slug.replace(/[^a-zA-Z0-9._-]/g, "-");
    await Bun.write(join(pagesDir, `${safeSlug}.md`), formatMarkdownPage(page));
  }

  async deletePage(slug: string): Promise<void> {
    const { dir } = await this.#resolveActiveDir();
    const safeSlug = slug.replace(/[^a-zA-Z0-9._-]/g, "-");
    const path = join(dir, "pages", `${safeSlug}.md`);
    if (await Bun.file(path).exists()) {
      await unlink(path);
    }
  }

  #safeRecordFilename(id: string): string {
    return `${id.replace(/[^a-zA-Z0-9._-]/g, "-")}.json`;
  }

  async #readRecordDir<T extends { readonly id: string }>(
    subDir: string,
    legacyFilename: string,
    sortFn?: (a: T, b: T) => number,
  ): Promise<readonly T[]> {
    const { dir } = await this.#resolveActiveDir();
    const recordDir = join(dir, subDir);
    try {
      const entries = await readdir(recordDir);
      const jsonFiles = entries.filter((f) => f.endsWith(".json")).sort();
      const records = await Promise.all(
        jsonFiles.map(async (f) => (await Bun.file(join(recordDir, f)).json()) as T),
      );
      if (sortFn) {
        return records.sort(sortFn);
      }
      return records.sort((a, b) => a.id.localeCompare(b.id));
    } catch {
      // Directory doesn't exist yet — dual-read legacy monolithic JSON file
      return this.#readJsonInDir<readonly T[]>(dir, legacyFilename, []);
    }
  }

  async #writeRecordDirIn<T extends { readonly id: string }>(
    dir: string,
    subDir: string,
    legacyFilename: string,
    items: readonly T[],
  ): Promise<void> {
    const recordDir = join(dir, subDir);
    await mkdir(recordDir, { recursive: true });
    const desiredFiles = new Set<string>();
    for (const item of items) {
      const filename = this.#safeRecordFilename(item.id);
      desiredFiles.add(filename);
      const filePath = join(recordDir, filename);
      const serialized = `${JSON.stringify(item, null, 2)}\n`;
      const existingFile = Bun.file(filePath);
      if (await existingFile.exists()) {
        const current = await existingFile.text();
        if (current === serialized) continue;
      }
      await Bun.write(filePath, serialized);
    }
    const existingEntries = await readdir(recordDir);
    for (const entry of existingEntries) {
      if (entry.endsWith(".json") && !desiredFiles.has(entry)) {
        await unlink(join(recordDir, entry)).catch(() => {});
      }
    }
    // Auto-migrate: remove superseded legacy monolithic file on write
    const legacyPath = join(dir, legacyFilename);
    if (await Bun.file(legacyPath).exists()) {
      await unlink(legacyPath).catch(() => {});
    }
  }

  async #writeRecordDir<T extends { readonly id: string }>(
    subDir: string,
    legacyFilename: string,
    items: readonly T[],
  ): Promise<void> {
    const { dir } = await this.#resolveActiveDir();
    await this.#writeRecordDirIn(dir, subDir, legacyFilename, items);
  }

  async listSources(): Promise<readonly DiscoverySource[]> {
    return this.#readRecordDir<DiscoverySource>(
      "sources",
      "sources.json",
      (a, b) => a.addedAt.localeCompare(b.addedAt) || a.id.localeCompare(b.id),
    );
  }

  async saveSources(sources: readonly DiscoverySource[]): Promise<void> {
    await this.#writeRecordDir("sources", "sources.json", sources);
  }

  async listDecisions(): Promise<readonly Decision[]> {
    return this.#readRecordDir<Decision>("decisions", "decisions.json");
  }

  async saveDecisions(decisions: readonly Decision[]): Promise<void> {
    await this.#writeRecordDir("decisions", "decisions.json", decisions);
  }

  async listGlossary(): Promise<readonly GlossaryTerm[]> {
    return this.#readRecordDir<GlossaryTerm>(
      "glossary",
      "glossary.json",
      (a, b) => a.term.localeCompare(b.term) || a.id.localeCompare(b.id),
    );
  }

  async saveGlossary(terms: readonly GlossaryTerm[]): Promise<void> {
    await this.#writeRecordDir("glossary", "glossary.json", terms);
  }

  async listDiagrams(): Promise<readonly Diagram[]> {
    return this.#readRecordDir<Diagram>("diagrams", "diagrams.json");
  }

  async saveDiagrams(diagrams: readonly Diagram[]): Promise<void> {
    await this.#writeRecordDir("diagrams", "diagrams.json", diagrams);
  }

  async listQuestions(): Promise<readonly Question[]> {
    return this.#readRecordDir<Question>(
      "questions",
      "questions.json",
      (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
    );
  }

  async saveQuestions(questions: readonly Question[]): Promise<void> {
    await this.#writeRecordDir("questions", "questions.json", questions);
  }

  async listComments(): Promise<readonly Comment[]> {
    return this.#readRecordDir<Comment>(
      "comments",
      "comments.json",
      (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
    );
  }

  async saveComments(comments: readonly Comment[]): Promise<void> {
    await this.#writeRecordDir("comments", "comments.json", comments);
  }

  #localDir(): string {
    return join(this.#rootDir, ".local");
  }

  async #ensureLocalGitignore(): Promise<void> {
    const localDir = this.#localDir();
    const gi = Bun.file(join(localDir, ".gitignore"));
    if (!(await gi.exists())) {
      await mkdir(localDir, { recursive: true });
      await Bun.write(join(localDir, ".gitignore"), "*\n");
    }
  }

  async listInbox(): Promise<readonly InboxEntry[]> {
    const { id, dir } = await this.#resolveActiveDir();
    const localInboxDir = join(this.#localDir(), "initiatives", id);
    const localFile = Bun.file(join(localInboxDir, "inbox.json"));
    if (await localFile.exists()) {
      return (await localFile.json()) as InboxEntry[];
    }
    // One-time transparent migration from legacy .atelier/initiatives/<id>/inbox.json
    const legacyFile = Bun.file(join(dir, "inbox.json"));
    if (await legacyFile.exists()) {
      const legacy = (await legacyFile.json()) as InboxEntry[];
      await this.saveInbox(legacy);
      await unlink(join(dir, "inbox.json")).catch(() => {});
      return legacy;
    }
    return [];
  }

  async saveInbox(entries: readonly InboxEntry[]): Promise<void> {
    const { id } = await this.#resolveActiveDir();
    await this.#ensureLocalGitignore();
    await this.#writeJsonInDir(
      join(this.#localDir(), "initiatives", id),
      "inbox.json",
      entries,
    );
  }

  // Signals stay workspace-wide under .atelier/.local/ so `atelier listen` receives signals
  // regardless of active initiative while keeping shareable .atelier/ artifacts clean.
  async listSignals(): Promise<readonly Signal[]> {
    const localFile = Bun.file(join(this.#localDir(), "signals.json"));
    if (await localFile.exists()) {
      return (await localFile.json()) as Signal[];
    }
    // One-time transparent migration from legacy .atelier/signals.json
    const legacyFile = Bun.file(join(this.#rootDir, "signals.json"));
    if (await legacyFile.exists()) {
      const legacy = (await legacyFile.json()) as Signal[];
      await this.saveSignals(legacy);
      await unlink(join(this.#rootDir, "signals.json")).catch(() => {});
      return legacy;
    }
    return [];
  }

  async saveSignals(signals: readonly Signal[]): Promise<void> {
    await this.#ensureLocalGitignore();
    await this.#writeJsonInDir(this.#localDir(), "signals.json", signals);
  }

  async getPlan(): Promise<ExecutablePlan | null> {
    const { dir } = await this.#resolveActiveDir();
    const metaFile = Bun.file(join(dir, "plan", "meta.json"));
    if (await metaFile.exists()) {
      const meta = (await metaFile.json()) as Omit<
        ExecutablePlan,
        "steps" | "archivedSteps"
      > & {
        readonly stepOrder?: readonly string[];
        readonly archivedStepOrder?: readonly string[];
      };
      const { stepOrder, archivedStepOrder, ...rest } = meta;
      const stepsRaw = await this.#readRecordDir<ExecutablePlan["steps"][number]>(
        join("plan", "steps"),
        "__no_legacy__",
      );
      const archivedRaw = await this.#readRecordDir<
        ExecutablePlan["steps"][number]
      >(join("plan", "archive"), "__no_legacy__");
      const orderBy = <T extends { readonly id: string }>(
        items: readonly T[],
        order?: readonly string[],
      ): readonly T[] => {
        if (!order || order.length === 0) return items;
        const idx = new Map(order.map((id, i) => [id, i]));
        return [...items].sort(
          (a, b) =>
            (idx.get(a.id) ?? Number.MAX_SAFE_INTEGER) -
              (idx.get(b.id) ?? Number.MAX_SAFE_INTEGER) ||
            a.id.localeCompare(b.id),
        );
      };
      const steps = orderBy(stepsRaw, stepOrder);
      const archivedSteps = orderBy(archivedRaw, archivedStepOrder);
      return {
        ...rest,
        steps,
        ...(archivedSteps.length > 0 ? { archivedSteps } : {}),
      };
    }
    return this.#readJsonInDir<ExecutablePlan | null>(dir, "plan.json", null);
  }

  async savePlan(plan: ExecutablePlan): Promise<void> {
    const { dir } = await this.#resolveActiveDir();
    const { steps, archivedSteps, ...rest } = plan;
    const meta = {
      ...rest,
      stepOrder: steps.map((s) => s.id),
      ...(archivedSteps && archivedSteps.length > 0
        ? { archivedStepOrder: archivedSteps.map((s) => s.id) }
        : {}),
    };
    await this.#writeJsonInDir(join(dir, "plan"), "meta.json", meta);
    await this.#writeRecordDirIn(
      dir,
      join("plan", "steps"),
      "__no_legacy__",
      steps,
    );
    await this.#writeRecordDirIn(
      dir,
      join("plan", "archive"),
      "__no_legacy__",
      archivedSteps ?? [],
    );
    const legacyPlanPath = join(dir, "plan.json");
    if (await Bun.file(legacyPlanPath).exists()) {
      await unlink(legacyPlanPath).catch(() => {});
    }
  }

  async getReport(): Promise<BuildReport | null> {
    return this.#readActiveJson<BuildReport | null>("report.json", null);
  }

  async saveReport(report: BuildReport): Promise<void> {
    await this.#writeActiveJson("report.json", report);
  }

  async getDependencyBaseline(): Promise<DependencyBaseline> {
    const { id, dir } = await this.#resolveActiveDir();
    const localPath = join(this.#localDir(), "initiatives", id, "dependencies.json");
    const localFile = Bun.file(localPath);
    if (await localFile.exists()) {
      return (await localFile.json()) as DependencyBaseline;
    }
    // Dual-read legacy .atelier/initiatives/<id>/dependencies.json
    const legacyFile = Bun.file(join(dir, "dependencies.json"));
    if (await legacyFile.exists()) {
      return (await legacyFile.json()) as DependencyBaseline;
    }
    return emptyDependencyBaseline();
  }

  async saveDependencyBaseline(baseline: DependencyBaseline): Promise<void> {
    const { id, dir } = await this.#resolveActiveDir();
    await this.#ensureLocalGitignore();
    await this.#writeJsonInDir(
      join(this.#localDir(), "initiatives", id),
      "dependencies.json",
      baseline,
    );
    // Auto-migrate: remove superseded legacy dependencies.json on write
    const legacyPath = join(dir, "dependencies.json");
    if (await Bun.file(legacyPath).exists()) {
      await unlink(legacyPath).catch(() => {});
    }
  }

  async getImpactReport(): Promise<ImpactReportDocument | null> {
    const { dir } = await this.#resolveActiveDir();
    const metaFile = Bun.file(join(dir, "impact", "meta.json"));
    if (await metaFile.exists()) {
      const meta = (await metaFile.json()) as Omit<
        ImpactReportDocument,
        "recordedMeasures"
      > & {
        readonly measureOrder?: readonly string[];
      };
      const { measureOrder, ...rest } = meta;
      const measuresRaw = await this.#readRecordDir<
        ImpactReportDocument["recordedMeasures"][number]
      >(join("impact", "measures"), "__no_legacy__");
      const idx = new Map((measureOrder ?? []).map((id, i) => [id, i]));
      const recordedMeasures = [...measuresRaw].sort(
        (a, b) =>
          (idx.get(a.id) ?? Number.MAX_SAFE_INTEGER) -
            (idx.get(b.id) ?? Number.MAX_SAFE_INTEGER) ||
          a.id.localeCompare(b.id),
      );
      return { ...rest, recordedMeasures };
    }
    return this.#readJsonInDir<ImpactReportDocument | null>(
      dir,
      "impact-report.json",
      null,
    );
  }

  async saveImpactReport(doc: ImpactReportDocument): Promise<void> {
    const { dir } = await this.#resolveActiveDir();
    const { recordedMeasures, ...rest } = doc;
    const meta = {
      ...rest,
      measureOrder: recordedMeasures.map((m) => m.id),
    };
    await this.#writeJsonInDir(join(dir, "impact"), "meta.json", meta);
    await this.#writeRecordDirIn(
      dir,
      join("impact", "measures"),
      "__no_legacy__",
      recordedMeasures,
    );
    const legacyPath = join(dir, "impact-report.json");
    if (await Bun.file(legacyPath).exists()) {
      await unlink(legacyPath).catch(() => {});
    }
  }

  async listIterations(): Promise<readonly ArchivedIteration[]> {
    const { dir } = await this.#resolveActiveDir();
    const iterDir = join(dir, "iterations");
    let files: string[];
    try {
      files = (await readdir(iterDir))
        .filter((f) => f.endsWith(".json"))
        .sort();
    } catch {
      return [];
    }
    const out: ArchivedIteration[] = [];
    for (const file of files) {
      try {
        const parsed = (await Bun.file(join(iterDir, file)).json()) as ArchivedIteration;
        if (parsed?.id) out.push(parsed);
      } catch {
        // Ignore malformed iteration archive files
      }
    }
    return out.sort((a, b) => b.number - a.number);
  }

  async saveIteration(iteration: ArchivedIteration): Promise<void> {
    const { dir } = await this.#resolveActiveDir();
    const iterDir = join(dir, "iterations");
    await mkdir(iterDir, { recursive: true });
    const safeId = iteration.id.replace(/[^a-zA-Z0-9._-]/g, "-");
    await Bun.write(
      join(iterDir, `${safeId}.json`),
      `${JSON.stringify(iteration, null, 2)}\n`,
    );
  }

  async #readActiveJson<T>(filename: string, fallback: T): Promise<T> {
    const { dir } = await this.#resolveActiveDir();
    return this.#readJsonInDir(dir, filename, fallback);
  }

  async #writeActiveJson(filename: string, data: unknown): Promise<void> {
    const { dir } = await this.#resolveActiveDir();
    await this.#writeJsonInDir(dir, filename, data);
  }

  async #readRootJson<T>(filename: string, fallback: T): Promise<T> {
    return this.#readJsonInDir(this.#rootDir, filename, fallback);
  }

  async #writeRootJson(filename: string, data: unknown): Promise<void> {
    await this.#writeJsonInDir(this.#rootDir, filename, data);
  }

  async #readJsonInDir<T>(
    dir: string,
    filename: string,
    fallback: T,
  ): Promise<T> {
    const file = Bun.file(join(dir, filename));
    if (!(await file.exists())) {
      return fallback;
    }
    return (await file.json()) as T;
  }

  async #writeJsonInDir(
    dir: string,
    filename: string,
    data: unknown,
  ): Promise<void> {
    await mkdir(dir, { recursive: true });
    await Bun.write(join(dir, filename), `${JSON.stringify(data, null, 2)}\n`);
  }
}
