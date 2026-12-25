import {
  type ArtifactId,
  type BuildReport,
  type Comment,
  type CommentTarget,
  type Decision,
  type Diagram,
  type DiscoverySource,
  applyMarkdownPatches,
  extractPageHeadings,
  type MarkdownPatchHunk,
  type ArchivedIteration,
  type ArchivedIterationPage,
  type DocumentTemplate,
  type DocumentType,
  decisionArtifactId,
  diagramArtifactId,
  type EvaluatedImpactReport,
  type ExecutablePlan,
  evaluateDependencyDrift,
  evaluateWorkspaceValidation,
  extractMermaidBlocks,
  type GlossaryTerm,
  type ImpactReportDocument,
  type ImpactVerdict,
  type InboxEntry,
  type InitiativeDriftReport,
  type InitiativeSummary,
  listDriftedArtifactsInPhaseOrder,
  mergePlaybooks,
  type MigrationPlan,
  normalizeEnabledPhases,
  type PageDocument,
  planWorkspaceMigration,
  type PhaseId,
  type PlanStep,
  type PlanStepStatus,
  type Playbook,
  pageArtifactId,
  type Question,
  type RecordedImpactMeasure,
  recordArtifactBaseline,
  resolveDocumentTemplate,
  resolvePlaybook,
  type Signal,
  type SignalItem,
  type SignalMode,
  type SignalTarget,
  validateSingleDiagram,
  type WorkspaceConfig,
  type WorkspaceValidationReport,
} from "../model/index.ts";
import { BUILTIN_PLAYBOOKS, DEFAULT_PLAYBOOK_ID } from "../playbooks/index.ts";
import type { DiagramSyntaxValidator } from "./ports/diagram-validator.ts";
import type { EventBus } from "./ports/event-bus.ts";
import type {
  WorkspaceRepository,
  WorkspaceSnapshot,
} from "./ports/workspace-repository.ts";

function nowIso(): string {
  return new Date().toISOString();
}

function makeId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
}

export class AtelierService {
  readonly #repo: WorkspaceRepository;
  readonly #events: EventBus;
  readonly #diagramValidator: DiagramSyntaxValidator | undefined;

  constructor(
    repo: WorkspaceRepository,
    events: EventBus,
    diagramValidator?: DiagramSyntaxValidator,
  ) {
    this.#repo = repo;
    this.#events = events;
    this.#diagramValidator = diagramValidator;
  }

  async init(
    title?: string,
    goal?: string,
    playbookId?: string,
  ): Promise<WorkspaceConfig> {
    return this.#repo.ensureInitialized(title, goal, playbookId);
  }

  async listInitiatives(): Promise<readonly InitiativeSummary[]> {
    await this.#repo.ensureInitialized();
    return this.#repo.listInitiatives();
  }

  async createInitiative(input: {
    readonly title: string;
    readonly goal?: string;
    readonly playbookId?: string;
  }): Promise<WorkspaceConfig> {
    const cfg = await this.#repo.createInitiative({
      title: input.title,
      goal:
        input.goal ??
        "Understand the problem, model the domain, and produce an executable plan.",
      playbookId: input.playbookId ?? DEFAULT_PLAYBOOK_ID,
    });
    this.#notify("initiative-created");
    return cfg;
  }

  async switchInitiative(id: string): Promise<WorkspaceConfig> {
    await this.#repo.setActiveInitiativeId(id);
    const cfg = await this.#repo.getConfig();
    this.#notify("initiative-switched");
    return cfg;
  }

  async deleteInitiative(id: string): Promise<void> {
    await this.#repo.deleteInitiative(id);
    this.#notify("initiative-deleted");
  }

  async listPlaybooks(): Promise<readonly Playbook[]> {
    await this.#repo.ensureInitialized();
    const [customPlaybooks, customTemplates] = await Promise.all([
      this.#repo.listCustomPlaybooks(),
      this.#repo.listCustomTemplates(),
    ]);
    return mergePlaybooks(BUILTIN_PLAYBOOKS, customPlaybooks, customTemplates);
  }

  async upsertPlaybook(input: Omit<Playbook, "source">): Promise<Playbook> {
    await this.#repo.ensureInitialized();
    const playbook: Playbook = { ...input, source: "custom" };
    await this.#repo.saveCustomPlaybook(playbook);
    this.#notify("playbook-updated");
    return playbook;
  }

  async deletePlaybook(id: string): Promise<void> {
    await this.#repo.ensureInitialized();
    await this.#repo.deleteCustomPlaybook(id);
    this.#notify("playbook-deleted");
  }

  /**
   * Moves a page to a target phase, optional parent page, and 0-based sibling position.
   * Prevents circular parent chains, moves descendant subtrees when changing phase,
   * and re-numbers sibling `order` values cleanly (10, 20, 30, ...).
   */
  async movePage(input: {
    readonly slug: string;
    readonly phase: PhaseId;
    readonly parentSlug?: string | null;
    readonly position: number;
  }): Promise<PageDocument> {
    await this.#repo.ensureInitialized();
    const pages = await this.#repo.listPages();
    const bySlug = new Map(pages.map((p) => [p.slug, p]));
    const target = bySlug.get(input.slug);
    if (!target) {
      throw new Error(`Page "${input.slug}" not found`);
    }

    const nextParentSlug = input.parentSlug ?? undefined;
    if (nextParentSlug === target.slug) {
      throw new Error(`Page "${target.slug}" cannot be its own parent`);
    }

    // Collect all descendants of target to prevent cycles and keep subtrees in sync on phase moves
    const descendants = new Set<string>();
    const collectDescendants = (parentSlug: string) => {
      for (const p of pages) {
        if (p.parentSlug === parentSlug && !descendants.has(p.slug)) {
          descendants.add(p.slug);
          collectDescendants(p.slug);
        }
      }
    };
    collectDescendants(target.slug);

    if (nextParentSlug && descendants.has(nextParentSlug)) {
      throw new Error(
        `Cannot move "${target.slug}" inside its own descendant "${nextParentSlug}"`,
      );
    }

    let nextPhase: PhaseId = input.phase;
    if (nextParentSlug) {
      const parentPage = bySlug.get(nextParentSlug);
      if (!parentPage) {
        throw new Error(`Parent page "${nextParentSlug}" not found`);
      }
      nextPhase = parentPage.phase;
    }

    const now = nowIso();
    const touchedIds: ArtifactId[] = [];

    // Update phase on all descendants if the page moved across phases
    if (nextPhase !== target.phase && descendants.size > 0) {
      for (const descSlug of descendants) {
        const desc = bySlug.get(descSlug);
        if (!desc) continue;
        const updatedDesc: PageDocument = {
          ...desc,
          phase: nextPhase,
          updatedAt: now,
        };
        await this.#repo.savePage(updatedDesc);
        bySlug.set(descSlug, updatedDesc);
        touchedIds.push(pageArtifactId(descSlug));
      }
    }

    // Gather target sibling list (excluding target itself), sorted by current order/slug
    const siblings = Array.from(bySlug.values())
      .filter(
        (p) =>
          p.slug !== target.slug &&
          p.phase === nextPhase &&
          (p.parentSlug ?? undefined) === nextParentSlug,
      )
      .sort((a, b) => a.order - b.order || a.slug.localeCompare(b.slug));

    const clampedPos = Math.max(0, Math.min(input.position, siblings.length));
    const { parentSlug: _oldParent, ...targetWithoutParent } = target;
    const movedBase: PageDocument = {
      ...targetWithoutParent,
      phase: nextPhase,
      ...(nextParentSlug ? { parentSlug: nextParentSlug } : {}),
      updatedAt: now,
    };

    // Sparse midpoint ordering (dec-storage-per-record): only rewrite the moved page
    // unless adjacent neighbors have no integer gap left, in which case rebalance sparsely.
    const prev = clampedPos > 0 ? siblings[clampedPos - 1] : undefined;
    const next =
      clampedPos < siblings.length ? siblings[clampedPos] : undefined;

    let midpointOrder: number | null = null;
    if (!prev && !next) {
      midpointOrder = 1000;
    } else if (!prev && next) {
      midpointOrder =
        next.order > 1 ? Math.floor(next.order / 2) : next.order - 1000;
    } else if (prev && !next) {
      midpointOrder = prev.order + 1000;
    } else if (prev && next && next.order - prev.order > 1) {
      midpointOrder = Math.floor((prev.order + next.order) / 2);
    }

    let savedMoved: PageDocument = movedBase;
    if (midpointOrder !== null) {
      savedMoved = {
        ...movedBase,
        order: midpointOrder,
        updatedAt: now,
      };
      await this.#repo.savePage(savedMoved);
      touchedIds.push(pageArtifactId(savedMoved.slug));
    } else {
      const orderedSiblings: PageDocument[] = [
        ...siblings.slice(0, clampedPos),
        movedBase,
        ...siblings.slice(clampedPos),
      ];
      for (let i = 0; i < orderedSiblings.length; i++) {
        const item = orderedSiblings[i]!;
        const nextOrder = (i + 1) * 1000;
        if (item.slug === target.slug || item.order !== nextOrder) {
          const nextDoc: PageDocument = {
            ...item,
            order: nextOrder,
            updatedAt: now,
          };
          await this.#repo.savePage(nextDoc);
          touchedIds.push(pageArtifactId(nextDoc.slug));
          if (nextDoc.slug === target.slug) {
            savedMoved = nextDoc;
          }
        }
      }
    }

    await this.#recordBaseline(touchedIds);
    this.#notify("page-updated");
    return savedMoved;
  }

  async closeIteration(summary?: string): Promise<ArchivedIteration> {
    await this.#repo.ensureInitialized();
    const snapshot = await this.#repo.getSnapshot();
    const settledPages = snapshot.pages.filter(
      (p) => snapshot.iterationStates[p.slug] === "settled",
    );
    if (settledPages.length === 0) {
      throw new Error(
        "No settled pages ready to archive. Complete plan execution and record success-criteria measurements first.",
      );
    }

    const toArchivedPage = (p: PageDocument): ArchivedIterationPage => ({
      slug: p.slug,
      phase: p.phase,
      title: p.title,
      summary: p.summary,
      body: p.body,
    });

    const nextNumber =
      snapshot.iterations.reduce((max, it) => Math.max(max, it.number), 0) + 1;
    const closedAt = nowIso();
    const iteration: ArchivedIteration = {
      id: makeId("iter"),
      number: nextNumber,
      closedAt,
      summary:
        summary?.trim() ||
        `Iteration #${nextNumber} (${settledPages.length} settled page${settledPages.length === 1 ? "" : "s"})`,
      problems: settledPages
        .filter((p) => p.phase === "discover")
        .map(toArchivedPage),
      decisionsAndBets: settledPages
        .filter((p) => p.phase === "discuss")
        .map(toArchivedPage),
      modelAndDesign: settledPages
        .filter((p) => p.phase === "model")
        .map(toArchivedPage),
      executedPlan: settledPages
        .filter((p) => p.phase === "plan")
        .map(toArchivedPage),
      decisionIds: snapshot.decisions.map((d) => d.id),
      executedStepTitles: (snapshot.plan?.steps ?? [])
        .filter((s) => s.status === "done")
        .map((s) => s.title),
      ...(snapshot.report
        ? {
            reportStatus: snapshot.report.status,
            reportSummary: snapshot.report.summary,
          }
        : {}),
      ...(snapshot.impactReport.summary
        ? { impactSummary: snapshot.impactReport.summary }
        : {}),
    };

    await this.#repo.saveIteration(iteration);
    for (const p of settledPages) {
      await this.#repo.deletePage(p.slug);
    }
    if (snapshot.plan && snapshot.plan.steps.some((s) => s.status === "done")) {
      const remainingSteps = snapshot.plan.steps.filter(
        (s) => s.status !== "done",
      );
      await this.#repo.savePlan({
        ...snapshot.plan,
        steps: remainingSteps,
        updatedAt: closedAt,
      });
    }
    await this.#appendInbox(
      `Closed Iteration #${nextNumber}: archived ${settledPages.length} settled page${settledPages.length === 1 ? "" : "s"}`,
      "plan",
      iteration.id,
    );
    this.#notify("iteration-closed");
    return iteration;
  }

  /**
   * Emits a signal asking the agent to absorb durable knowledge from the given page(s)
   * using each phase's playbook `absorbGuidance`, update incoming links, and then delete them.
   */
  async emitAbsorbPagesSignal(slugs: readonly string[]): Promise<Signal | null> {
    await this.#repo.ensureInitialized();
    const [pages, snap] = await Promise.all([
      this.#repo.listPages(),
      this.#repo.getSnapshot(),
    ]);
    const bySlug = new Map(pages.map((p) => [p.slug, p]));
    const targets = [...new Set(slugs)]
      .map((s) => bySlug.get(s))
      .filter((p): p is PageDocument => p !== undefined);
    if (targets.length === 0) return null;

    const phaseById = new Map(snap.playbook.phases.map((ph) => [ph.id, ph]));
    const sections = targets.map((p) => {
      const phaseSpec = phaseById.get(p.phase);
      const guidance =
        phaseSpec?.absorbGuidance ??
        "Preserve any durable decisions, invariants, or facts in canonical documents, update incoming `page:` links, then delete the page via `atelier delete-page` and run `atelier validate`.";
      return `- **${p.title}** (\`page:${p.slug}\`, phase: \`${p.phase}\`): ${guidance}`;
    });

    const deleteCmds = targets
      .map((p) => `\`atelier delete-page --slug ${p.slug}\``)
      .join(", ");

    return this.emitSignal({
      mode: targets.length > 1 ? "batch" : "single",
      signalTarget: "workspace",
      items: [
        {
          action: "update-downstream",
          phase: targets[0]!.phase,
          target: {
            kind: "page",
            id: targets.length === 1 ? targets[0]!.slug : "absorb-pages",
            label:
              targets.length === 1
                ? `Absorb & remove "${targets[0]!.title}"`
                : `Absorb & remove ${targets.length} pages`,
          },
          message:
            `Absorb & Remove the following page(s) cleanly without losing durable knowledge:\n${sections.join("\n")}\n\n` +
            `After absorbing relevant content and updating any incoming \`page:\` links, delete the page(s) (${deleteCmds}) and run \`atelier validate\` to confirm 0 broken links.`,
          metadata: {
            mode: "absorb-and-remove",
            slugs: targets.map((p) => p.slug),
          },
        },
      ],
    });
  }

  /**
   * Emits a signal asking the agent to merge multiple selected pages into one cohesive document,
   * repoint incoming links/parentSlug/dependsOn references, delete the merged-away pages, and validate.
   */
  async emitMergePagesSignal(
    slugs: readonly string[],
    targetSlug?: string,
  ): Promise<Signal | null> {
    await this.#repo.ensureInitialized();
    const pages = await this.#repo.listPages();
    const bySlug = new Map(pages.map((p) => [p.slug, p]));
    const targets = [...new Set(slugs)]
      .map((s) => bySlug.get(s))
      .filter((p): p is PageDocument => p !== undefined);
    if (targets.length < 2) return null;

    const primary =
      (targetSlug ? bySlug.get(targetSlug) : undefined) ?? targets[0]!;
    const secondary = targets.filter((p) => p.slug !== primary.slug);
    const listLines = targets.map(
      (p) =>
        `- **${p.title}** (\`page:${p.slug}\`, phase: \`${p.phase}\`)${p.slug === primary.slug ? " ← primary destination" : ""}`,
    );
    const deleteCmds = secondary
      .map((p) => `\`atelier delete-page --slug ${p.slug}\``)
      .join(", ");

    return this.emitSignal({
      mode: "batch",
      signalTarget: "workspace",
      items: [
        {
          action: "update-downstream",
          phase: primary.phase,
          target: {
            kind: "page",
            id: primary.slug,
            label: `Merge ${targets.length} pages into "${primary.title}"`,
          },
          message:
            `Merge the following ${targets.length} pages into a single cohesive document (\`page:${primary.slug}\`):\n${listLines.join("\n")}\n\n` +
            `Steps:\n` +
            `1. Synthesize and deduplicate all durable content, invariants, diagrams, and links into \`page:${primary.slug}\` (updating its title/summary if needed via \`atelier upsert-page\`).\n` +
            `2. Repoint any incoming \`page:\` links, \`parentSlug\`, and \`dependsOn\` references across other pages from the merged-away slugs to \`${primary.slug}\`.\n` +
            `3. Delete the merged-away page(s) (${deleteCmds}).\n` +
            `4. Run \`atelier validate\` to confirm 0 broken links or orphans.`,
          metadata: {
            mode: "merge-pages",
            slugs: targets.map((p) => p.slug),
            targetSlug: primary.slug,
          },
        },
      ],
    });
  }

  async deletePage(slug: string): Promise<void> {
    await this.#repo.ensureInitialized();
    await this.#repo.deletePage(slug);
    this.#notify("page-deleted");
  }

  async getSnapshot(): Promise<WorkspaceSnapshot> {
    await this.#repo.ensureInitialized();
    return this.#repo.getSnapshot();
  }

  async updateConfig(patch: {
    title?: string;
    goal?: string;
    enabledPhases?: readonly PhaseId[];
  }): Promise<WorkspaceConfig> {
    const current = await this.#repo.ensureInitialized();
    const next: WorkspaceConfig = {
      ...current,
      title: patch.title ?? current.title,
      goal: patch.goal ?? current.goal,
      enabledPhases: patch.enabledPhases
        ? normalizeEnabledPhases(patch.enabledPhases)
        : current.enabledPhases,
      updatedAt: nowIso(),
    };
    await this.#repo.saveConfig(next);
    this.#notify("config-updated");
    return next;
  }

  async upsertPage(input: {
    slug: string;
    phase: PhaseId;
    docType?: DocumentType;
    order?: number;
    parentSlug?: string | null;
    dependsOn?: readonly string[];
    title: string;
    summary: string;
    guidance?: string;
    body: string;
  }): Promise<PageDocument> {
    await this.#repo.ensureInitialized();
    const existing = (await this.#repo.listPages()).find(
      (p) => p.slug === input.slug,
    );
    const resolvedParent =
      input.parentSlug === null
        ? undefined
        : (input.parentSlug ?? existing?.parentSlug);
    const resolvedDependsOn =
      input.dependsOn !== undefined ? input.dependsOn : existing?.dependsOn;
    const page: PageDocument = {
      slug: input.slug,
      phase: input.phase,
      docType: input.docType ?? existing?.docType ?? "note",
      order: input.order ?? existing?.order ?? 100,
      ...(resolvedParent ? { parentSlug: resolvedParent } : {}),
      ...(resolvedDependsOn && resolvedDependsOn.length > 0
        ? { dependsOn: [...resolvedDependsOn] }
        : {}),
      title: input.title,
      summary: input.summary,
      ...(input.guidance !== undefined
        ? { guidance: input.guidance }
        : existing?.guidance
          ? { guidance: existing.guidance }
          : {}),
      body: input.body,
      updatedAt: nowIso(),
    };
    const intrinsicErrors = evaluateWorkspaceValidation({
      pages: [page],
      diagrams: [],
      templates: await this.listTemplates(),
    }).issues.filter(
      (i) =>
        i.severity === "error" &&
        (i.code === "page-invalid-slug" ||
          i.code === "page-empty-title" ||
          i.code === "page-invalid-phase" ||
          i.code === "page-invalid-status" ||
          i.code === "page-unclosed-code-fence" ||
          i.code === "diagram-missing-source"),
    );
    if (intrinsicErrors.length > 0) {
      throw new Error(
        `Invalid page "${page.slug}": ${intrinsicErrors.map((e) => e.message).join("; ")}`,
      );
    }
    if (this.#diagramValidator) {
      const mermaidBlocks = extractMermaidBlocks([page], []);
      const failures = await this.#diagramValidator.validateMermaidBlocks(mermaidBlocks);
      if (failures.length > 0) {
        throw new Error(
          `Invalid Mermaid diagram in page "${page.slug}": ${failures.map((f) => `${f.location}: ${f.message}`).join("; ")}`,
        );
      }
    }
    await this.#repo.savePage(page);
    await this.#recordBaseline([pageArtifactId(page.slug)]);
    await this.#appendInbox(
      `Updated document "${page.title}"`,
      page.phase,
      page.slug,
    );
    this.#notify("page-updated");
    return page;
  }

  async listTemplates(): Promise<readonly DocumentTemplate[]> {
    const config = await this.#repo.ensureInitialized();
    const playbooks = await this.listPlaybooks();
    return resolvePlaybook(config.playbookId, playbooks).templates;
  }

  async upsertTemplate(
    input: Omit<DocumentTemplate, "source">,
  ): Promise<DocumentTemplate> {
    await this.#repo.ensureInitialized();
    const template: DocumentTemplate = { ...input, source: "custom" };
    await this.#repo.saveCustomTemplate(template);
    await this.#appendInbox(
      `Saved document template "${template.label}" (${template.id})`,
      template.defaultPhase,
      template.id,
    );
    this.#notify("template-updated");
    return template;
  }

  async deleteTemplate(id: string): Promise<void> {
    await this.#repo.ensureInitialized();
    await this.#repo.deleteCustomTemplate(id);
    this.#notify("template-deleted");
  }

  async createPageFromTemplate(input: {
    templateId: DocumentType;
    phase?: PhaseId;
    title?: string;
    slug?: string;
  }): Promise<PageDocument> {
    await this.#repo.ensureInitialized();
    const templates = await this.listTemplates();
    const tpl = resolveDocumentTemplate(input.templateId, templates);
    const phase = input.phase ?? tpl.defaultPhase;
    const title = (input.title ?? tpl.defaultTitle).trim() || tpl.defaultTitle;
    const baseSlug =
      input.slug ??
      `${phase}-${title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "")
        .slice(0, 48)}-${Date.now().toString(36).slice(-4)}`;
    return this.upsertPage({
      slug: baseSlug,
      phase,
      docType: tpl.id,
      order: tpl.defaultOrder,
      ...(tpl.defaultParentSlug ? { parentSlug: tpl.defaultParentSlug } : {}),
      title,
      summary: tpl.defaultSummary,
      ...(tpl.guidance ? { guidance: tpl.guidance } : {}),
      body: tpl.initialBody,
    });
  }

  async scaffoldMissingTemplates(
    phase?: PhaseId,
  ): Promise<readonly PageDocument[]> {
    await this.#repo.ensureInitialized();
    const [existing, templates] = await Promise.all([
      this.#repo.listPages(),
      this.listTemplates(),
    ]);
    const existingTypes = new Set(
      existing.map((p) => `${p.phase}:${p.docType}`),
    );
    const existingSlugs = new Set(existing.map((p) => p.slug));
    const created: PageDocument[] = [];
    const now = nowIso();

    for (const tpl of templates) {
      if (!tpl.autoScaffold) continue;
      if (phase && tpl.defaultPhase !== phase) continue;
      if (
        existingSlugs.has(tpl.defaultSlug) ||
        existingTypes.has(`${tpl.defaultPhase}:${tpl.id}`)
      ) {
        continue;
      }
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
      await this.#repo.savePage(page);
      created.push(page);
    }

    if (created.length > 0) {
      this.#notify("templates-scaffolded");
    }
    return created;
  }

  async addSource(input: {
    title: string;
    kind: DiscoverySource["kind"];
    content: string;
    url?: string;
    attachments?: DiscoverySource["attachments"];
  }): Promise<DiscoverySource> {
    await this.#repo.ensureInitialized();
    const sources = await this.#repo.listSources();
    const item: DiscoverySource = {
      id: makeId("src"),
      title: input.title,
      kind: input.kind,
      content: input.content,
      ...(input.url ? { url: input.url } : {}),
      ...(input.attachments && input.attachments.length > 0
        ? { attachments: input.attachments }
        : {}),
      addedAt: nowIso(),
    };
    await this.#repo.saveSources([...sources, item]);
    await this.#recordBaseline(["sources"]);
    await this.#appendInbox(
      `Added discovery source "${item.title}"`,
      "discover",
      item.id,
    );
    this.#notify("source-added");
    return item;
  }

  async upsertDecision(input: {
    id?: string;
    title: string;
    verdict: string;
    rationale: string;
    reversalCost: "cheap" | "hard";
    status?: "proposed" | "accepted";
    dependsOn?: readonly string[];
    linkedPhases?: readonly PhaseId[];
  }): Promise<Decision> {
    await this.#repo.ensureInitialized();
    const now = nowIso();
    const existing = await this.#repo.listDecisions();
    const id = input.id ?? makeId("dec");
    const isEdit = existing.some((d) => d.id === id);

    const decision: Decision = {
      id,
      title: input.title,
      verdict: input.verdict,
      rationale: input.rationale,
      reversalCost: input.reversalCost,
      status: input.status ?? "accepted",
      dependsOn: input.dependsOn ?? [],
      linkedPhases: input.linkedPhases ?? ["discuss"],
      updatedAt: now,
    };

    const next: readonly Decision[] = isEdit
      ? existing.map((d) => (d.id === id ? decision : d))
      : [...existing, decision];

    await this.#repo.saveDecisions(next);
    await this.#recordBaseline([decisionArtifactId(decision.id)]);
    await this.#appendInbox(
      `${isEdit ? "Updated" : "Recorded"} decision "${decision.title}"`,
      "discuss",
      decision.id,
    );
    this.#notify("decision-upserted");
    return decision;
  }

  async upsertGlossaryTerm(input: {
    id?: string;
    area: string;
    term: string;
    definition: string;
    aliases?: readonly string[];
    invariants?: readonly string[];
  }): Promise<GlossaryTerm> {
    await this.#repo.ensureInitialized();
    const existing = await this.#repo.listGlossary();
    const id = input.id ?? makeId("term");
    const term: GlossaryTerm = {
      id,
      area: input.area || "core",
      term: input.term,
      definition: input.definition,
      aliases: input.aliases ?? [],
      invariants: input.invariants ?? [],
      updatedAt: nowIso(),
    };
    const exists = existing.some((t) => t.id === id);
    const next = exists
      ? existing.map((t) => (t.id === id ? term : t))
      : [...existing, term];
    await this.#repo.saveGlossary(next);
    await this.#recordBaseline(["glossary"]);
    await this.#appendInbox(
      `Updated glossary term "${term.term}" (${term.area})`,
      "model",
      term.id,
    );
    this.#notify("glossary-updated");
    return term;
  }

  async deleteGlossaryTerm(
    id: string,
  ): Promise<{ deleted: boolean; id: string }> {
    await this.#repo.ensureInitialized();
    const existing = await this.#repo.listGlossary();
    const target = existing.find((t) => t.id === id);
    if (!target) {
      return { deleted: false, id };
    }
    const next = existing.filter((t) => t.id !== id);
    await this.#repo.saveGlossary(next);
    await this.#recordBaseline(["glossary"]);
    await this.#appendInbox(
      `Removed glossary term "${target.term}" (${target.area})`,
      "model",
      id,
    );
    this.#notify("glossary-updated");
    return { deleted: true, id };
  }

  async upsertDiagram(input: Omit<Diagram, "updatedAt">): Promise<Diagram> {
    await this.#repo.ensureInitialized();
    const existing = await this.#repo.listDiagrams();
    const diagram: Diagram = { ...input, updatedAt: nowIso() };
    const structuralErrors = validateSingleDiagram(diagram).filter(
      (i) => i.severity === "error",
    );
    if (structuralErrors.length > 0) {
      throw new Error(
        `Invalid diagram "${diagram.id}": ${structuralErrors.map((e) => e.message).join("; ")}`,
      );
    }
    if (this.#diagramValidator && diagram.kind === "mermaid") {
      const mermaidBlocks = extractMermaidBlocks([], [diagram]);
      const failures = await this.#diagramValidator.validateMermaidBlocks(mermaidBlocks);
      if (failures.length > 0) {
        throw new Error(
          `Invalid Mermaid diagram "${diagram.id}": ${failures.map((f) => f.message).join("; ")}`,
        );
      }
    }
    const exists = existing.some((d) => d.id === diagram.id);
    const next = exists
      ? existing.map((d) => (d.id === diagram.id ? diagram : d))
      : [...existing, diagram];
    await this.#repo.saveDiagrams(next);
    await this.#recordBaseline([diagramArtifactId(diagram.id)]);
    await this.#appendInbox(
      `Updated diagram "${diagram.title}"`,
      diagram.phase,
      diagram.id,
    );
    this.#notify("diagram-updated");
    return diagram;
  }

  async upsertQuestion(input: {
    id?: string;
    phase: PhaseId;
    title: string;
    prompt: string;
    kind: Question["kind"];
    reversalCost: "cheap" | "hard";
    options?: Question["options"];
  }): Promise<Question> {
    await this.#repo.ensureInitialized();
    const existing = await this.#repo.listQuestions();
    const id = input.id ?? makeId("q");
    const question: Question = {
      id,
      phase: input.phase,
      title: input.title,
      prompt: input.prompt ?? "",
      kind: input.kind ?? "single-choice",
      reversalCost: input.reversalCost ?? "cheap",
      options: input.options ?? [],
      status: "open",
      createdAt: nowIso(),
    };
    const exists = existing.some((q) => q.id === id);
    const next = exists
      ? existing.map((q) => (q.id === id ? question : q))
      : [...existing, question];
    await this.#repo.saveQuestions(next);
    await this.#appendInbox(
      `New question: "${question.title}"`,
      question.phase,
      question.id,
    );
    this.#notify("question-upserted");
    return question;
  }

  async answerQuestion(
    id: string,
    selectedOptionIds: readonly string[],
    freeText: string,
    emitSignal = true,
  ): Promise<Question> {
    await this.#repo.ensureInitialized();
    const existing = await this.#repo.listQuestions();
    const found = existing.find((q) => q.id === id);
    if (!found) {
      throw new Error(`Question not found: ${id}`);
    }
    const updated: Question = {
      ...found,
      status: "answered",
      answer: {
        selectedOptionIds,
        freeText,
        answeredAt: nowIso(),
      },
    };
    await this.#repo.saveQuestions(
      existing.map((q) => (q.id === id ? updated : q)),
    );
    if (emitSignal) {
      await this.emitSignal({
        mode: "single",
        signalTarget: "workspace",
        items: [
          {
            action: "answer-question",
            phase: found.phase,
            target: { kind: "question", id: found.id, label: found.title },
            message: freeText || `Selected: ${selectedOptionIds.join(", ")}`,
            metadata: { selectedOptionIds, freeText },
          },
        ],
      });
    } else {
      this.#notify("question-answered");
    }
    return updated;
  }

  async answerQuestionsBatch(
    answers: readonly {
      readonly id: string;
      readonly selectedOptionIds: readonly string[];
      readonly freeText: string;
    }[],
    emitSignal = true,
  ): Promise<readonly Question[]> {
    await this.#repo.ensureInitialized();
    const existing = await this.#repo.listQuestions();
    const byId = new Map(existing.map((q) => [q.id, q]));
    const now = nowIso();
    const updatedMap = new Map<string, Question>();
    const updatedList: Question[] = [];

    for (const item of answers) {
      const found = byId.get(item.id);
      if (!found) {
        throw new Error(`Question not found: ${item.id}`);
      }
      const updated: Question = {
        ...found,
        status: "answered",
        answer: {
          selectedOptionIds: item.selectedOptionIds,
          freeText: item.freeText,
          answeredAt: now,
        },
      };
      updatedMap.set(item.id, updated);
      updatedList.push(updated);
    }

    if (updatedList.length === 0) return [];

    await this.#repo.saveQuestions(
      existing.map((q) => updatedMap.get(q.id) ?? q),
    );

    if (emitSignal) {
      await this.emitSignal({
        mode: updatedList.length > 1 ? "batch" : "single",
        signalTarget: "workspace",
        items: updatedList.map((q) => ({
          action: "answer-question" as const,
          phase: q.phase,
          target: { kind: "question" as const, id: q.id, label: q.title },
          message:
            q.answer?.freeText ||
            `Selected: ${(q.answer?.selectedOptionIds ?? []).join(", ")}`,
          metadata: {
            selectedOptionIds: q.answer?.selectedOptionIds ?? [],
            freeText: q.answer?.freeText ?? "",
          },
        })),
      });
    } else {
      await this.#appendInbox(
        `Answered ${updatedList.length} question(s)`,
        updatedList[0]?.phase ?? "discuss",
      );
    }

    this.#notify("question-answered");
    return updatedList;
  }

  async addComment(input: {
    phase: PhaseId;
    target: CommentTarget;
    author: "human" | "agent";
    body: string;
    status?: Comment["status"];
    context?: Comment["context"];
  }): Promise<Comment> {
    await this.#repo.ensureInitialized();
    const existing = await this.#repo.listComments();
    const now = nowIso();
    const comment: Comment = {
      id: makeId("cmt"),
      phase: input.phase,
      target: input.target,
      author: input.author,
      body: input.body,
      status: input.status ?? "queued",
      context: input.context ?? {
        phase: input.phase,
        selfDev: input.target.kind === "ui-element",
        ...(input.target.textSelection?.quote
          ? { targetExcerpt: input.target.textSelection.quote }
          : input.target.region?.textExcerpt
            ? { targetExcerpt: input.target.region.textExcerpt }
            : {}),
      },
      createdAt: now,
      updatedAt: now,
    };
    await this.#repo.saveComments([...existing, comment]);
    this.#notify("comment-added");
    return comment;
  }

  async updateComment(
    id: string,
    patch: {
      body?: string;
      status?: Comment["status"];
      resolutionNote?: string;
    },
  ): Promise<Comment> {
    await this.#repo.ensureInitialized();
    const comments = await this.#repo.listComments();
    const found = comments.find((c) => c.id === id);
    if (!found) {
      throw new Error(`Comment not found: ${id}`);
    }
    const now = nowIso();
    const nextStatus = patch.status ?? found.status;
    const updated: Comment = {
      ...found,
      body: patch.body !== undefined ? patch.body : found.body,
      status: nextStatus,
      updatedAt: now,
      ...(patch.resolutionNote !== undefined
        ? { resolutionNote: patch.resolutionNote }
        : {}),
      ...(nextStatus === "resolved" && !found.resolvedAt
        ? { resolvedAt: now }
        : {}),
    };
    await this.#repo.saveComments(
      comments.map((c) => (c.id === id ? updated : c)),
    );
    this.#notify("comment-updated");
    return updated;
  }

  async deleteComment(id: string): Promise<void> {
    await this.#repo.ensureInitialized();
    const comments = await this.#repo.listComments();
    const next = comments.filter((c) => c.id !== id);
    await this.#repo.saveComments(next);
    this.#notify("comment-deleted");
  }

  async linkCommentToSignal(
    commentId: string,
    signalId: string,
  ): Promise<void> {
    const comments = await this.#repo.listComments();
    const next = comments.map((c) =>
      c.id === commentId ? { ...c, signalId, updatedAt: nowIso() } : c,
    );
    await this.#repo.saveComments(next);
  }

  async flushQueuedComments(
    signalTarget: SignalTarget = "workspace",
  ): Promise<Signal | null> {
    await this.#repo.ensureInitialized();
    const comments = await this.#repo.listComments();
    const isSelfDevComment = (c: Comment) =>
      c.target.kind === "ui-element" || c.context?.selfDev === true;

    const matchesTarget = (c: Comment) =>
      c.status === "queued" &&
      c.author === "human" &&
      (signalTarget === "self-dev"
        ? isSelfDevComment(c)
        : !isSelfDevComment(c));

    const queued = comments.filter(matchesTarget);
    if (queued.length === 0) return null;

    const signal = await this.emitSignal({
      mode: queued.length === 1 ? "single" : "batch",
      signalTarget,
      items: queued.map((c) => ({
        action:
          signalTarget === "self-dev"
            ? "self-dev-edit"
            : queued.length === 1
              ? "comment"
              : "batch-comments",
        phase: c.phase,
        target: c.target,
        message: c.body,
        metadata: {
          commentId: c.id,
          commentStatus: "sent",
          ...(c.context ? { context: c.context } : {}),
        },
      })),
    });

    const queuedIds = new Set(queued.map((c) => c.id));
    const now = nowIso();
    const updated = comments.map((c) =>
      queuedIds.has(c.id)
        ? { ...c, status: "sent" as const, signalId: signal.id, updatedAt: now }
        : c,
    );
    await this.#repo.saveComments(updated);
    this.#notify("comments-flushed");
    return signal;
  }

  async emitSignal(input: {
    mode: SignalMode;
    signalTarget: SignalTarget;
    items: readonly SignalItem[];
  }): Promise<Signal> {
    await this.#repo.ensureInitialized();
    const signals = await this.#repo.listSignals();
    const signal: Signal = {
      id: makeId("sig"),
      mode: input.mode,
      signalTarget: input.signalTarget,
      items: input.items,
      status: "pending",
      createdAt: nowIso(),
    };
    await this.#repo.saveSignals([...signals, signal]);
    this.#events.publish({ type: "signal-emitted", signal });
    this.#notify("signal-emitted");
    return signal;
  }

  async listPendingSignals(target?: SignalTarget): Promise<readonly Signal[]> {
    await this.#repo.ensureInitialized();
    const signals = await this.#repo.listSignals();
    return signals.filter(
      (s) => s.status === "pending" && (!target || s.signalTarget === target),
    );
  }

  async acknowledgeSignal(id: string): Promise<Signal> {
    await this.#repo.ensureInitialized();
    const signals = await this.#repo.listSignals();
    const found = signals.find((s) => s.id === id);
    if (!found) {
      throw new Error(`Signal not found: ${id}`);
    }
    if (found.status !== "pending") return found;
    const acknowledged: Signal = {
      ...found,
      status: "acknowledged",
      acknowledgedAt: nowIso(),
    };
    await this.#repo.saveSignals(
      signals.map((s) => (s.id === id ? acknowledged : s)),
    );
    this.#notify("signal-acknowledged");
    return acknowledged;
  }

  async cancelSignal(
    id: string,
    reason = "Cancelled by user",
  ): Promise<Signal> {
    return this.completeSignal(id, reason);
  }

  async completeSignal(id: string, agentSummary: string): Promise<Signal> {
    await this.#repo.ensureInitialized();
    const signals = await this.#repo.listSignals();
    const found = signals.find((s) => s.id === id);
    if (!found) {
      throw new Error(`Signal not found: ${id}`);
    }
    const now = nowIso();
    const completed: Signal = {
      ...found,
      status: "completed",
      completedAt: now,
      agentSummary,
    };
    // Prune addressed signals so signals.json stays clean (summary is preserved in inbox).
    await this.#repo.saveSignals(
      signals.filter((s) => s.id !== id && s.status !== "completed"),
    );

    // Auto-clean linked self-dev comments (ui-element / screen-region) and resolve workspace comments.
    const referencedCommentIds = new Set<string>();
    for (const item of found.items) {
      const cid = item.metadata?.commentId;
      if (typeof cid === "string") referencedCommentIds.add(cid);
    }
    const comments = await this.#repo.listComments();
    let commentsChanged = false;
    const updatedComments = [];
    for (const c of comments) {
      if (referencedCommentIds.has(c.id) || c.signalId === id) {
        commentsChanged = true;
        if (
          c.target.kind === "ui-element" ||
          c.target.kind === "screen-region"
        ) {
          continue;
        }
        updatedComments.push({
          ...c,
          status: "resolved" as const,
          resolutionNote: agentSummary,
          resolvedAt: now,
          updatedAt: now,
        });
      } else {
        updatedComments.push(c);
      }
    }
    if (commentsChanged) {
      await this.#repo.saveComments(updatedComments);
    }

    await this.#appendInbox(
      agentSummary,
      found.items[0]?.phase ?? "discover",
      id,
    );
    this.#notify("signal-completed");
    return completed;
  }

  async markInboxRead(id?: string): Promise<void> {
    await this.#repo.ensureInitialized();
    const entries = await this.#repo.listInbox();
    const next = entries.map((e) =>
      !id || e.id === id ? { ...e, read: true } : e,
    );
    await this.#repo.saveInbox(next);
    this.#notify("inbox-updated");
  }

  async deleteInbox(id?: string): Promise<void> {
    await this.#repo.ensureInitialized();
    const next = id
      ? (await this.#repo.listInbox()).filter((e) => e.id !== id)
      : [];
    await this.#repo.saveInbox(next);
    this.#notify("inbox-updated");
  }

  async savePlan(
    plan: Omit<ExecutablePlan, "updatedAt">,
  ): Promise<ExecutablePlan> {
    await this.#repo.ensureInitialized();
    const existing = await this.#repo.getPlan();
    const existingById = new Map((existing?.steps ?? []).map((s) => [s.id, s]));
    const mergedSteps: PlanStep[] = plan.steps.map((step) => {
      if (step.status !== undefined) {
        return {
          ...step,
          ...(step.status === "done" && !step.completedAt
            ? { completedAt: nowIso() }
            : {}),
        };
      }
      const prev = existingById.get(step.id);
      if (
        prev &&
        prev.title === step.title &&
        prev.description === step.description
      ) {
        return {
          ...step,
          status: prev.status ?? "pending",
          ...(prev.completedAt ? { completedAt: prev.completedAt } : {}),
          ...(prev.note ? { note: prev.note } : {}),
        };
      }
      return { ...step, status: "pending" };
    });

    const preservedArchive =
      plan.archivedSteps !== undefined
        ? plan.archivedSteps
        : existing?.archivedSteps;
    const saved: ExecutablePlan = {
      ...plan,
      steps: mergedSteps,
      ...(preservedArchive && preservedArchive.length > 0
        ? { archivedSteps: preservedArchive }
        : {}),
      updatedAt: nowIso(),
    };
    await this.#repo.savePlan(saved);
    await this.#recordBaseline(["plan"]);
    await this.#appendInbox(
      `Updated executable plan "${saved.title}"`,
      "plan",
      "plan",
    );
    this.#notify("plan-updated");
    return saved;
  }

  async updatePlanStepStatus(
    stepId: string,
    status: PlanStepStatus,
    note?: string,
  ): Promise<ExecutablePlan> {
    await this.#repo.ensureInitialized();
    const existing = await this.#repo.getPlan();
    if (!existing) throw new Error("No executable plan saved yet");
    let found = false;
    const now = nowIso();
    const steps: PlanStep[] = existing.steps.map((step) => {
      if (step.id !== stepId) return step;
      found = true;
      const nextNote = note !== undefined ? note : step.note;
      return {
        id: step.id,
        title: step.title,
        description: step.description,
        status,
        ...(status === "done" ? { completedAt: now } : {}),
        ...(nextNote ? { note: nextNote } : {}),
      };
    });
    if (!found) throw new Error(`Plan step not found: ${stepId}`);
    const saved: ExecutablePlan = { ...existing, steps, updatedAt: now };
    await this.#repo.savePlan(saved);
    this.#notify("plan-step-updated");
    return saved;
  }

  async emitExecutePlanSignal(
    stepIds?: readonly string[],
  ): Promise<Signal | null> {
    await this.#repo.ensureInitialized();
    const plan = await this.#repo.getPlan();
    if (!plan) throw new Error("No executable plan saved yet");
    const isActionable = (s: PlanStep) => {
      const st = s.status ?? "pending";
      return st === "pending" || st === "in-progress";
    };
    const targetSteps =
      stepIds && stepIds.length > 0
        ? plan.steps.filter(
            (s) => stepIds.includes(s.id) && (s.status ?? "pending") !== "on-hold",
          )
        : plan.steps.filter(isActionable);
    if (targetSteps.length === 0) return null;

    const onHoldSteps = plan.steps.filter((s) => s.status === "on-hold");
    const onHoldNotice =
      onHoldSteps.length > 0
        ? `\n\nDo NOT execute these ON-HOLD step(s) (explicitly deferred):\n${onHoldSteps
            .map(
              (s) =>
                `- [${s.id}] ${s.title}${s.note ? ` (${s.note})` : ""}`,
            )
            .join("\n")}`
        : "";

    const lines = targetSteps.map(
      (s) => `- [${s.id}] ${s.title}: ${s.description}`,
    );
    const checks = plan.checks
      .map((c) => `- ${c.description}${c.command ? ` (\`${c.command}\`)` : ""}`)
      .join("\n");

    return this.emitSignal({
      mode: targetSteps.length > 1 ? "batch" : "single",
      signalTarget: "workspace",
      items: [
        {
          action: "execute-plan",
          phase: "plan",
          target: {
            kind: "plan-step",
            id: targetSteps.length === 1 ? targetSteps[0]!.id : "plan-todos",
            label:
              targetSteps.length === 1
                ? targetSteps[0]!.title
                : `${targetSteps.length} actionable plan steps`,
          },
          message:
            `Execute the following actionable plan step(s) in the codebase:\n${lines.join("\n")}` +
            `${onHoldNotice}\n\n` +
            `Verification checks to pass:\n${checks}\n\n` +
            `As each step completes, mark it done via \`atelier complete-step <step-id> --status done\`. After verification passes, submit the build report via \`atelier submit-report\` (which automatically archives completed steps out of the active plan) or run \`atelier archive-done-steps\`.`,
          metadata: {
            planTitle: plan.title,
            stepIds: targetSteps.map((s) => s.id),
            onHoldStepIds: onHoldSteps.map((s) => s.id),
          },
        },
      ],
    });
  }

  /**
   * Moves all `done` steps out of active `plan.steps` into `plan.archivedSteps`
   * so the executable plan stays minimal and focused strictly on remaining + on-hold work.
   */
  async archiveCompletedPlanSteps(): Promise<{
    readonly plan: ExecutablePlan;
    readonly archivedCount: number;
  }> {
    await this.#repo.ensureInitialized();
    const existing = await this.#repo.getPlan();
    if (!existing) throw new Error("No executable plan saved yet");

    const now = nowIso();
    const doneSteps = existing.steps
      .filter((s) => s.status === "done")
      .map((s) => (s.completedAt ? s : { ...s, completedAt: now }));
    if (doneSteps.length === 0) {
      return { plan: existing, archivedCount: 0 };
    }

    const remainingSteps = existing.steps.filter((s) => s.status !== "done");
    const priorArchive = existing.archivedSteps ?? [];
    const archivedById = new Map<string, PlanStep>();
    for (const s of priorArchive) archivedById.set(s.id, s);
    for (const s of doneSteps) archivedById.set(s.id, s);

    const saved: ExecutablePlan = {
      ...existing,
      steps: remainingSteps,
      archivedSteps: [...archivedById.values()],
      updatedAt: now,
    };
    await this.#repo.savePlan(saved);
    await this.#recordBaseline(["plan"]);
    await this.#appendInbox(
      `Archived ${doneSteps.length} completed plan step${doneSteps.length === 1 ? "" : "s"}`,
      "plan",
      "plan",
    );
    this.#notify("plan-updated");
    return { plan: saved, archivedCount: doneSteps.length };
  }

  /**
   * Clears `archivedSteps` history from the plan without affecting active steps, checks, or measures.
   */
  async clearArchivedPlanSteps(): Promise<ExecutablePlan> {
    await this.#repo.ensureInitialized();
    const existing = await this.#repo.getPlan();
    if (!existing) throw new Error("No executable plan saved yet");
    const { archivedSteps: _removed, ...rest } = existing;
    const saved: ExecutablePlan = {
      ...rest,
      updatedAt: nowIso(),
    };
    await this.#repo.savePlan(saved);
    await this.#recordBaseline(["plan"]);
    this.#notify("plan-updated");
    return saved;
  }

  async saveReport(
    report: Omit<BuildReport, "updatedAt">,
    options?: { readonly keepDoneSteps?: boolean },
  ): Promise<BuildReport> {
    await this.#repo.ensureInitialized();
    const saved: BuildReport = { ...report, updatedAt: nowIso() };
    await this.#repo.saveReport(saved);
    if (saved.status === "passed" && !options?.keepDoneSteps) {
      const plan = await this.#repo.getPlan();
      if (plan && plan.steps.some((s) => s.status === "done")) {
        await this.archiveCompletedPlanSteps();
      }
    }
    await this.#recordBaseline(["report"]);
    await this.#appendInbox(
      `Submitted build report (${saved.status})`,
      "plan",
      "report",
    );
    this.#notify("report-updated");
    return saved;
  }

  async getImpactReport(): Promise<EvaluatedImpactReport> {
    const snap = await this.#repo.getSnapshot();
    return snap.impactReport;
  }

  async saveImpactReport(input: {
    readonly summary: string;
    readonly overallVerdict?: ImpactVerdict | null;
    readonly recordedMeasures: readonly RecordedImpactMeasure[];
  }): Promise<EvaluatedImpactReport> {
    await this.#repo.ensureInitialized();
    const doc: ImpactReportDocument = {
      summary: input.summary,
      ...(input.overallVerdict ? { overallVerdict: input.overallVerdict } : {}),
      recordedMeasures: [...input.recordedMeasures],
      updatedAt: nowIso(),
    };
    await this.#repo.saveImpactReport(doc);
    await this.#appendInbox(
      "Updated Atelier Impact report",
      "plan",
      "impact-report",
    );
    this.#notify("impact-report-updated");
    const snap = await this.#repo.getSnapshot();
    return snap.impactReport;
  }

  async getDriftReport(): Promise<InitiativeDriftReport> {
    await this.#repo.ensureInitialized();
    const [
      pages,
      sources,
      decisions,
      glossary,
      diagrams,
      plan,
      report,
      baseline,
      templates,
    ] = await Promise.all([
      this.#repo.listPages(),
      this.#repo.listSources(),
      this.#repo.listDecisions(),
      this.#repo.listGlossary(),
      this.#repo.listDiagrams(),
      this.#repo.getPlan(),
      this.#repo.getReport(),
      this.#repo.getDependencyBaseline(),
      this.listTemplates(),
    ]);
    return evaluateDependencyDrift(
      {
        pages,
        sources,
        decisions,
        glossary,
        diagrams,
        plan,
        report,
        templates,
      },
      baseline,
    );
  }

  /**
   * Marks specific artifacts (or all drifted artifacts when omitted) as freshly reconciled
   * against their current upstream content hashes.
   */
  async markArtifactsReconciled(
    artifactIds?: readonly ArtifactId[],
  ): Promise<InitiativeDriftReport> {
    await this.#repo.ensureInitialized();
    const [
      pages,
      sources,
      decisions,
      glossary,
      diagrams,
      plan,
      report,
      previous,
      templates,
    ] = await Promise.all([
      this.#repo.listPages(),
      this.#repo.listSources(),
      this.#repo.listDecisions(),
      this.#repo.listGlossary(),
      this.#repo.listDiagrams(),
      this.#repo.getPlan(),
      this.#repo.getReport(),
      this.#repo.getDependencyBaseline(),
      this.listTemplates(),
    ]);
    const baseInput = {
      pages,
      sources,
      decisions,
      glossary,
      diagrams,
      plan,
      report,
      templates,
    };
    const idsToReconcile =
      artifactIds && artifactIds.length > 0
        ? artifactIds
        : evaluateDependencyDrift(baseInput, previous).nodes.map((n) => n.id);
    const now = nowIso();
    const evalInput = {
      pages,
      sources,
      decisions,
      glossary,
      diagrams,
      plan,
      report,
      templates,
    };
    const nextBaseline = recordArtifactBaseline(
      evalInput,
      previous,
      idsToReconcile,
      now,
    );
    await this.#repo.saveDependencyBaseline(nextBaseline);
    this.#notify("dependencies-reconciled");
    return evaluateDependencyDrift(evalInput, nextBaseline);
  }

  /**
   * Runs full workspace integrity & diagram validation (structural, referential, SVG layout,
   * and headless Mermaid v11 syntax parsing when a DiagramSyntaxValidator is configured).
   */
  async validateWorkspace(): Promise<WorkspaceValidationReport> {
    await this.#repo.ensureInitialized();
    const [pages, diagrams, decisions, comments, questions, templates] =
      await Promise.all([
        this.#repo.listPages(),
        this.#repo.listDiagrams(),
        this.#repo.listDecisions(),
        this.#repo.listComments(),
        this.#repo.listQuestions(),
        this.listTemplates(),
      ]);
    const mermaidBlocks = extractMermaidBlocks(pages, diagrams);
    const mermaidFailures = this.#diagramValidator
      ? await this.#diagramValidator.validateMermaidBlocks(mermaidBlocks)
      : [];
    return evaluateWorkspaceValidation(
      {
        pages,
        diagrams,
        templates,
        decisions,
        comments,
        questions,
        mermaidFailures,
      },
      nowIso(),
    );
  }

  /**
   * Emits a deterministic signal asking the agent to repair workspace validation issues
   * (broken links, invalid/overlapping diagrams, missing embeds, cycles, etc.).
   */
  async planMigration(): Promise<MigrationPlan> {
    const [snapshot, validation] = await Promise.all([
      this.getSnapshot(),
      this.validateWorkspace(),
    ]);
    const playbooks = await this.listPlaybooks();
    const playbook =
      playbooks.find((p) => p.id === snapshot.config.playbookId) ??
      BUILTIN_PLAYBOOKS[0]!;
    return planWorkspaceMigration(snapshot, validation, playbook);
  }

  async applyDeterministicMigrations(): Promise<{
    readonly appliedCount: number;
    readonly appliedIds: readonly string[];
    readonly remainingPlan: MigrationPlan;
  }> {
    const initial = await this.planMigration();
    const appliedIds: string[] = [];

    for (const item of initial.deterministic) {
      const action = item.action;
      if (!action) continue;
      if (action.op === "prune-invalid-phases") {
        await this.updateConfig({ enabledPhases: action.nextEnabledPhases });
        appliedIds.push(item.id);
      } else if (action.op === "remap-page-phase") {
        const pages = await this.#repo.listPages();
        const page = pages.find((p) => p.slug === action.slug);
        if (page) {
          await this.upsertPage({
            slug: page.slug,
            phase: action.toPhase,
            docType: page.docType,
            order: page.order,
            parentSlug: page.parentSlug ?? null,
            title: page.title,
            summary: page.summary,
            body: page.body,
            ...(page.guidance ? { guidance: page.guidance } : {}),
            ...(page.dependsOn ? { dependsOn: page.dependsOn } : {}),
          });
          appliedIds.push(item.id);
        }
      } else if (action.op === "remap-page-doctype") {
        const pages = await this.#repo.listPages();
        const page = pages.find((p) => p.slug === action.slug);
        if (page) {
          await this.upsertPage({
            slug: page.slug,
            phase: page.phase,
            docType: action.toDocType,
            order: page.order,
            parentSlug: page.parentSlug ?? null,
            title: page.title,
            summary: page.summary,
            body: page.body,
            ...(page.guidance ? { guidance: page.guidance } : {}),
            ...(page.dependsOn ? { dependsOn: page.dependsOn } : {}),
          });
          appliedIds.push(item.id);
        }
      }
    }

    const remainingPlan = await this.planMigration();
    return {
      appliedCount: appliedIds.length,
      appliedIds,
      remainingPlan,
    };
  }

  async emitMigrationSignal(): Promise<Signal | null> {
    const plan = await this.planMigration();
    if (!plan.llmPrompt || plan.llmAssisted.length === 0) return null;
    return this.emitSignal({
      mode: plan.llmAssisted.length > 1 ? "batch" : "single",
      signalTarget: "workspace",
      items: [
        {
          action: "update-downstream",
          target: {
            kind: "page",
            id: "workspace-migration",
            label: `Migrate ${plan.llmAssisted.length} workspace item(s)`,
          },
          message: plan.llmPrompt,
          metadata: {
            mode: "workspace-migration",
            itemIds: plan.llmAssisted.map((i) => i.id),
          },
        },
      ],
    });
  }

  async emitFixValidationSignal(
    artifactId?: ArtifactId,
  ): Promise<Signal | null> {
    const report = await this.validateWorkspace();
    const relevant = artifactId
      ? report.issues.filter((i) => i.artifactId === artifactId)
      : report.issues;
    if (relevant.length === 0) return null;

    const lines = relevant.map(
      (i) =>
        `- [${i.severity.toUpperCase()} · ${i.code}] ${i.location}: ${i.message}${i.suggestion ? ` (${i.suggestion})` : ""}`,
    );

    return this.emitSignal({
      mode: relevant.length > 1 ? "batch" : "single",
      signalTarget: "workspace",
      items: [
        {
          action: "update-downstream",
          target: {
            kind: artifactId?.startsWith("diagram:") ? "diagram" : "page",
            id: artifactId ?? "workspace-validation",
            label: artifactId
              ? `Fix validation issues in ${artifactId}`
              : `Fix ${relevant.length} workspace validation issue(s)`,
          },
          message: `Fix the following Atelier workspace integrity and diagram validation issues, then run \`atelier validate\` to confirm 0 errors:\n${lines.join("\n")}`,
          metadata: {
            issueCount: relevant.length,
            errorCount: relevant.filter((i) => i.severity === "error").length,
            warningCount: relevant.filter((i) => i.severity === "warning").length,
            codes: [...new Set(relevant.map((i) => i.code))],
          },
        },
      ],
    });
  }

  /**
   * Emits a deterministic `update-downstream` signal enumerating every drifted artifact
   * in topological phase order along with the exact upstream changes that caused drift.
   */
  async emitReconcileSignal(
    targetArtifactIds?: readonly ArtifactId[],
  ): Promise<Signal | null> {
    const report = await this.getDriftReport();
    const filterSet =
      targetArtifactIds && targetArtifactIds.length > 0
        ? new Set(targetArtifactIds)
        : null;
    const drifted = listDriftedArtifactsInPhaseOrder(report).filter(
      (n) => !filterSet || filterSet.has(n.id),
    );
    if (drifted.length === 0) return null;

    const summaryLines = drifted.map((node) => {
      const upList = node.staleReasons
        .map((r) => `${r.upstreamLabel} (${r.upstreamId}: ${r.reason})`)
        .join("; ");
      return `- [${node.phase}] ${node.label} (${node.id}) <- changed upstreams: ${upList}`;
    });

    return this.emitSignal({
      mode: drifted.length > 1 ? "batch" : "single",
      signalTarget: "workspace",
      items: [
        {
          action: "update-downstream",
          phase: drifted[0]!.phase,
          target: {
            kind: "page",
            id: drifted.length === 1 ? drifted[0]!.id : "initiative-drift",
            label:
              drifted.length === 1
                ? drifted[0]!.label
                : `${drifted.length} drifted artifacts across initiative`,
          },
          message: `Reconcile drifted downstream artifacts in phase order so the initiative stays consistent:\n${summaryLines.join("\n")}\n\nAfter updating each artifact (or verifying no content change is needed), run \`atelier reconcile\` for any verified unchanged artifacts.`,
          metadata: {
            driftedArtifactIds: drifted.map((n) => n.id),
            staleReasonsByArtifact: Object.fromEntries(
              drifted.map((n) => [n.id, n.staleReasons]),
            ),
          },
        },
      ],
    });
  }

  async #recordBaseline(reconciledIds: readonly ArtifactId[]): Promise<void> {
    const [
      pages,
      sources,
      decisions,
      glossary,
      diagrams,
      plan,
      report,
      previous,
      templates,
    ] = await Promise.all([
      this.#repo.listPages(),
      this.#repo.listSources(),
      this.#repo.listDecisions(),
      this.#repo.listGlossary(),
      this.#repo.listDiagrams(),
      this.#repo.getPlan(),
      this.#repo.getReport(),
      this.#repo.getDependencyBaseline(),
      this.listTemplates(),
    ]);
    const nextBaseline = recordArtifactBaseline(
      {
        pages,
        sources,
        decisions,
        glossary,
        diagrams,
        plan,
        report,
        templates,
      },
      previous,
      reconciledIds,
      nowIso(),
    );
    await this.#repo.saveDependencyBaseline(nextBaseline);
  }

  async #appendInbox(
    summary: string,
    phase: PhaseId,
    targetId?: string,
  ): Promise<void> {
    const entries = await this.#repo.listInbox();
    const entry: InboxEntry = {
      id: makeId("inb"),
      summary,
      phase,
      ...(targetId ? { targetId } : {}),
      read: false,
      createdAt: nowIso(),
    };
    await this.#repo.saveInbox([entry, ...entries].slice(0, 100));
  }

  async patchPage(
    slug: string,
    hunks: readonly MarkdownPatchHunk[],
    meta?: { readonly title?: string; readonly summary?: string },
  ): Promise<{ readonly page: PageDocument; readonly hunksApplied: number }> {
    await this.#repo.ensureInitialized();
    const pages = await this.#repo.listPages();
    const existing = pages.find((p) => p.slug === slug);
    if (!existing) {
      throw new Error(`Page not found: ${slug}`);
    }
    const { body, hunksApplied } = applyMarkdownPatches(existing.body, hunks);
    const saved = await this.upsertPage({
      slug: existing.slug,
      phase: existing.phase,
      docType: existing.docType,
      order: existing.order,
      parentSlug: existing.parentSlug ?? null,
      ...(existing.dependsOn ? { dependsOn: existing.dependsOn } : {}),
      title: meta?.title ?? existing.title,
      summary: meta?.summary ?? existing.summary,
      ...(existing.guidance ? { guidance: existing.guidance } : {}),
      body,
    });
    return { page: saved, hunksApplied };
  }

  async getPage(slug: string): Promise<PageDocument | null> {
    await this.#repo.ensureInitialized();
    const pages = await this.#repo.listPages();
    return pages.find((p) => p.slug === slug) ?? null;
  }

  async listPages(phase?: PhaseId): Promise<readonly PageDocument[]> {
    await this.#repo.ensureInitialized();
    const pages = await this.#repo.listPages();
    return phase ? pages.filter((p) => p.phase === phase) : pages;
  }

  async listDecisions(filter?: {
    readonly cost?: "cheap" | "hard";
    readonly status?: "proposed" | "accepted";
  }): Promise<readonly Decision[]> {
    await this.#repo.ensureInitialized();
    let decisions = await this.#repo.listDecisions();
    if (filter?.cost) {
      decisions = decisions.filter((d) => d.reversalCost === filter.cost);
    }
    if (filter?.status) {
      decisions = decisions.filter((d) => d.status === filter.status);
    }
    return decisions;
  }

  async listQuestions(filter?: {
    readonly phase?: PhaseId;
    readonly status?: "open" | "answered";
  }): Promise<readonly Question[]> {
    await this.#repo.ensureInitialized();
    let questions = await this.#repo.listQuestions();
    if (filter?.phase) {
      questions = questions.filter((q) => q.phase === filter.phase);
    }
    if (filter?.status) {
      questions = questions.filter((q) => q.status === filter.status);
    }
    return questions;
  }

  async listIterations(): Promise<readonly ArchivedIteration[]> {
    await this.#repo.ensureInitialized();
    return this.#repo.listIterations();
  }

  async getIteration(id: string): Promise<ArchivedIteration | null> {
    await this.#repo.ensureInitialized();
    const all = await this.#repo.listIterations();
    return all.find((it) => it.id === id) ?? null;
  }

  async getPlanDirect(): Promise<ExecutablePlan | null> {
    await this.#repo.ensureInitialized();
    return this.#repo.getPlan();
  }

  async getOutline(): Promise<{
    readonly initiative: { readonly id: string; readonly title: string; readonly goal: string };
    readonly pages: readonly {
      readonly slug: string;
      readonly phase: PhaseId;
      readonly title: string;
      readonly summary: string;
      readonly state: string;
    }[];
    readonly openQuestions: readonly { readonly id: string; readonly phase: PhaseId; readonly title: string }[];
    readonly hardDecisions: readonly { readonly id: string; readonly title: string; readonly status: string }[];
    readonly driftCount: number;
    readonly plan: { readonly title: string; readonly done: number; readonly total: number } | null;
    readonly archivedIterations: number;
  }> {
    await this.#repo.ensureInitialized();
    const snap = await this.#repo.getSnapshot();
    return {
      initiative: {
        id: snap.activeInitiativeId,
        title: snap.config.title,
        goal: snap.config.goal,
      },
      pages: snap.pages.map((p) => ({
        slug: p.slug,
        phase: p.phase,
        title: p.title,
        summary: p.summary,
        state: snap.iterationStates[p.slug] ?? "open",
      })),
      openQuestions: snap.questions
        .filter((q) => q.status === "open")
        .map((q) => ({ id: q.id, phase: q.phase, title: q.title })),
      hardDecisions: snap.decisions
        .filter((d) => d.reversalCost === "hard")
        .map((d) => ({ id: d.id, title: d.title, status: d.status })),
      driftCount: snap.drift.driftedCount,
      plan: snap.plan
        ? {
            title: snap.plan.title,
            done: snap.plan.steps.filter((s) => s.status === "done").length,
            total: snap.plan.steps.length,
          }
        : null,
      archivedIterations: snap.iterations.length,
    };
  }

  async getContextFor(artifactId: string): Promise<{
    readonly targetId: string;
    readonly target: unknown;
    readonly directUpstreams: readonly { readonly id: string; readonly label: string; readonly summary?: string }[];
    readonly directDownstreams: readonly { readonly id: string; readonly label: string }[];
    readonly linkedDecisions: readonly { readonly id: string; readonly title: string; readonly verdict: string }[];
    readonly openQuestions: readonly { readonly id: string; readonly title: string }[];
  }> {
    await this.#repo.ensureInitialized();
    const snap = await this.#repo.getSnapshot();
    const normalizedId = artifactId.includes(":") ? artifactId : `page:${artifactId}`;
    const node = snap.drift.nodes.find((n) => n.id === normalizedId);
    const pageBySlug = new Map(snap.pages.map((p) => [p.slug, p]));
    const decById = new Map(snap.decisions.map((d) => [d.id, d]));

    let target: unknown = null;
    let targetPhase: PhaseId | undefined;
    if (normalizedId.startsWith("page:")) {
      const p = pageBySlug.get(normalizedId.slice(5));
      if (p) {
        target = {
          slug: p.slug,
          phase: p.phase,
          title: p.title,
          summary: p.summary,
          headings: extractPageHeadings(p.body),
          body: p.body,
        };
        targetPhase = p.phase;
      }
    } else if (normalizedId.startsWith("decision:")) {
      target = decById.get(normalizedId.slice(9)) ?? null;
    } else if (normalizedId === "plan") {
      target = snap.plan;
      targetPhase = "plan";
    }

    const directUpstreams = (node?.directUpstreams ?? []).map((uid) => {
      const upNode = snap.drift.nodes.find((n) => n.id === uid);
      const p = uid.startsWith("page:") ? pageBySlug.get(uid.slice(5)) : undefined;
      return {
        id: uid,
        label: upNode?.label ?? uid,
        ...(p?.summary ? { summary: p.summary } : {}),
      };
    });

    const directDownstreams = (node?.directDownstreams ?? []).map((did) => {
      const dnNode = snap.drift.nodes.find((n) => n.id === did);
      return { id: did, label: dnNode?.label ?? did };
    });

    const linkedDecisions = snap.decisions
      .filter(
        (d) =>
          (node?.directUpstreams.includes(`decision:${d.id}`) ?? false) ||
          (targetPhase ? d.linkedPhases.includes(targetPhase) : false),
      )
      .slice(0, 12)
      .map((d) => ({ id: d.id, title: d.title, verdict: d.verdict }));

    const openQuestions = snap.questions
      .filter((q) => q.status === "open" && (!targetPhase || q.phase === targetPhase))
      .map((q) => ({ id: q.id, title: q.title }));

    return {
      targetId: normalizedId,
      target,
      directUpstreams,
      directDownstreams,
      linkedDecisions,
      openQuestions,
    };
  }

  async buildWarmSignalPayload(signal: Signal): Promise<Record<string, unknown>> {
    await this.#repo.ensureInitialized();
    const isUiSignal =
      signal.signalTarget === "self-dev" ||
      signal.items.some(
        (it) =>
          it.target?.kind === "ui-element" ||
          it.target?.kind === "screen-region",
      );

    // Strip noisy viewport only on plain workspace signals; always keep for UI/region signals
    const cleanedItems = signal.items.map((it) => {
      if (isUiSignal) return it;
      const meta = it.metadata as Record<string, unknown> | undefined;
      const ctx = meta?.context as Record<string, unknown> | undefined;
      if (!ctx || !("viewport" in ctx)) return it;
      const { viewport: _dropped, ...restCtx } = ctx;
      return {
        ...it,
        metadata: { ...meta, context: restCtx },
      };
    });

    // Build compact warm context bundle for the primary target page if present
    let contextBundle: Record<string, unknown> | undefined;
    const firstItem = signal.items[0];
    const targetSlug =
      firstItem?.target?.kind === "page"
        ? firstItem.target.id
        : firstItem?.target?.kind === "text-selection"
          ? firstItem.target.textSelection?.pageSlug
          : undefined;

    if (targetSlug && !isUiSignal) {
      const page = await this.getPage(targetSlug);
      if (page) {
        const decisions = await this.#repo.listDecisions();
        contextBundle = {
          targetSlug: page.slug,
          targetTitle: page.title,
          targetSummary: page.summary,
          targetHeadings: extractPageHeadings(page.body).slice(0, 12),
          directUpstreams: page.dependsOn ?? [],
          linkedDecisionIds: decisions
            .filter((d) => d.linkedPhases.includes(page.phase))
            .map((d) => d.id)
            .slice(0, 10),
        };
      }
    }

    return {
      ...signal,
      items: cleanedItems,
      ...(contextBundle ? { contextBundle } : {}),
    };
  }

  #notify(reason: string): void {
    this.#events.publish({ type: "workspace-updated", at: nowIso(), reason });
  }
}
