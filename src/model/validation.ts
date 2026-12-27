import type { AgentCatalog } from "./agents.ts";
import type { CollectionRecordsMap, CollectionSpec } from "./collections.ts";
import type { Playbook, PlaybookValidator } from "./playbook.ts";
import type { DocumentTemplate } from "./templates.ts";
import type {
  ArchivedIteration,
  Comment,
  PageDocument,
  PhaseId,
  WorkspaceConfig,
} from "./workspace.ts";

export type ValidationSeverity = "error" | "warning";

export type ValidationCategory =
  "page" | "record" | "reference" | "template" | "comment" | (string & {});

export type CoreValidationCode =
  | "page-invalid-slug"
  | "comment-orphaned-target"
  | "page-duplicate-slug"
  | "page-empty-title"
  | "page-empty-body"
  | "page-invalid-phase"
  | "page-unknown-template"
  | "page-missing-parent"
  | "page-parent-cycle"
  | "page-missing-dependency"
  | "page-dependency-cycle"
  | "page-unclosed-code-fence"
  | "page-broken-link"
  | "mermaid-syntax"
  | "mermaid-broken-link";

export type ValidationCode = CoreValidationCode | (string & {});

export interface ValidationIssue {
  readonly severity: ValidationSeverity;
  readonly category: ValidationCategory;
  readonly code: ValidationCode;
  readonly artifactId: string;
  readonly location: string;
  readonly message: string;
  readonly suggestion?: string;
}

export interface ExtractedMermaidBlock {
  readonly sourceId: string;
  readonly artifactId: string;
  readonly location: string;
  readonly source: string;
}

/** Tells validation that `playbook` only stands in for one that is not loaded. */
export function missingPlaybook(
  config: Pick<WorkspaceConfig, "playbookId">,
  playbook: Pick<Playbook, "id">,
): Pick<WorkspaceValidationInput, "missingPlaybookId"> {
  return config.playbookId && config.playbookId !== playbook.id
    ? { missingPlaybookId: config.playbookId }
    : {};
}

export interface MermaidParseFailure {
  readonly artifactId: string;
  readonly location: string;
  readonly message: string;
}

export interface WorkspaceValidationInput {
  /** Set when the Playbook of the initiative could not be loaded. */
  readonly missingPlaybookId?: string;
  readonly pages: readonly PageDocument[];
  readonly templates: readonly DocumentTemplate[];
  readonly playbook?: Playbook;
  readonly records?: CollectionRecordsMap;
  readonly collections?: readonly CollectionSpec[];
  readonly comments?: readonly Comment[];
  /** Closed iterations, so that a validator can tell finished content from missing content. */
  readonly iterations?: readonly ArchivedIteration[];
  readonly mermaidFailures?: readonly MermaidParseFailure[];
  readonly extraValidators?: readonly PlaybookValidator[];
  /** The agents of the initiative. */
  readonly agents?: AgentCatalog;
}

export interface WorkspaceValidationSummary {
  readonly pageCount: number;
  readonly recordCount: number;
  readonly inlineMermaidCount: number;
  readonly errorCount: number;
  readonly warningCount: number;
}

export interface WorkspaceValidationReport {
  readonly valid: boolean;
  readonly checkedAt: string;
  readonly summary: WorkspaceValidationSummary;
  readonly issues: readonly ValidationIssue[];
}

const VALID_SLUG_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/;
const PAGE_LINK_RE = /\]\((?:page:|#page:)([a-zA-Z0-9._-]+)\)/g;
const MERMAID_PAGE_LINK_RE = /(?:page:|#page:)([a-zA-Z0-9._-]+)/g;

interface MarkdownScanResult {
  readonly unclosedFenceLine: number | null;
  readonly pageLinks: readonly {
    readonly slug: string;
    readonly line: number;
  }[];
  readonly mermaidBlocks: readonly {
    readonly code: string;
    readonly startLine: number;
  }[];
}

function scanPageMarkdown(body: string): MarkdownScanResult {
  const lines = body.split("\n");
  const pageLinks: { slug: string; line: number }[] = [];
  const mermaidBlocks: { code: string; startLine: number }[] = [];

  let inFence = false;
  let fenceStartLine = 0;
  let fenceLang = "";
  let fenceBuf: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    const lineNo = i + 1;
    const fenceMatch = line.match(/^\s*```(.*)$/);
    if (fenceMatch) {
      if (!inFence) {
        inFence = true;
        fenceStartLine = lineNo;
        fenceLang = (fenceMatch[1] ?? "").trim().toLowerCase();
        fenceBuf = [];
      } else {
        if (fenceLang === "mermaid") {
          mermaidBlocks.push({
            code: fenceBuf.join("\n").trim(),
            startLine: fenceStartLine,
          });
        }
        inFence = false;
        fenceLang = "";
        fenceBuf = [];
      }
      continue;
    }

    if (inFence) {
      fenceBuf.push(line);
      continue;
    }

    for (const m of line.matchAll(PAGE_LINK_RE)) {
      if (m[1]) pageLinks.push({ slug: m[1], line: lineNo });
    }
  }

  return {
    unclosedFenceLine: inFence ? fenceStartLine : null,
    pageLinks,
    mermaidBlocks,
  };
}

/**
 * Extracts inline Mermaid blocks from Core pages so infrastructure adapters
 * (e.g. headless Mermaid parser) can parse-check them.
 */
export function extractMermaidBlocks(
  pages: readonly PageDocument[],
  extraBlocks: readonly ExtractedMermaidBlock[] = [],
): readonly ExtractedMermaidBlock[] {
  const blocks: ExtractedMermaidBlock[] = [...extraBlocks];

  for (const page of pages) {
    const scanned = scanPageMarkdown(page.body);
    scanned.mermaidBlocks.forEach((b, idx) => {
      blocks.push({
        sourceId: `page:${page.slug}:mermaid:${idx}`,
        artifactId: `page:${page.slug}`,
        location: `page:${page.slug}:L${b.startLine}`,
        source: b.code,
      });
    });
  }

  return blocks;
}

export function detectDirectedCycles(
  nodes: readonly string[],
  getDeps: (id: string) => readonly string[],
): readonly (readonly string[])[] {
  const state = new Map<string, "visiting" | "visited">();
  const stack: string[] = [];
  const cycles: string[][] = [];
  const reported = new Set<string>();

  const dfs = (id: string) => {
    state.set(id, "visiting");
    stack.push(id);
    for (const dep of getDeps(id)) {
      const depState = state.get(dep);
      if (depState === "visiting") {
        const idx = stack.indexOf(dep);
        if (idx >= 0) {
          const cycle = [...stack.slice(idx), dep];
          const key = [...cycle.slice(0, -1)].sort().join("|");
          if (!reported.has(key)) {
            reported.add(key);
            cycles.push(cycle);
          }
        }
      } else if (!depState) {
        dfs(dep);
      }
    }
    stack.pop();
    state.set(id, "visited");
  };

  for (const id of nodes) {
    if (!state.has(id)) dfs(id);
  }
  return cycles;
}

/**
 * Pure Core workspace validator.
 * Checks universal page integrity, links, cycles, orphan comments, Mermaid syntax,
 * and invokes any registered Playbook validators.
 */
export function evaluateWorkspaceValidation(
  input: WorkspaceValidationInput,
  checkedAt = new Date().toISOString(),
): WorkspaceValidationReport {
  const issues: ValidationIssue[] = [];
  const validPhases = new Set<PhaseId>(
    (input.playbook?.phases ?? []).map((p) => p.id),
  );
  const templateIds = new Set<string>([
    "note",
    ...input.templates.map((t) => t.id),
    ...(input.playbook?.templates ?? []).map((t) => t.id),
  ]);

  const pageSlugs = new Set<string>();
  const seenSlugs = new Set<string>();
  for (const p of input.pages) {
    pageSlugs.add(p.slug);
    if (seenSlugs.has(p.slug)) {
      issues.push({
        severity: "error",
        category: "page",
        code: "page-duplicate-slug",
        artifactId: `page:${p.slug}`,
        location: `page:${p.slug}`,
        message: `Duplicate page slug "${p.slug}".`,
      });
    }
    seenSlugs.add(p.slug);
  }

  if (input.missingPlaybookId) {
    // Every other rule comes from the Playbook, so checking them would only add noise.
    return {
      valid: false,
      checkedAt,
      summary: {
        pageCount: input.pages.length,
        recordCount: Object.values(input.records ?? {}).flat().length,
        inlineMermaidCount: 0,
        errorCount: 1,
        warningCount: 0,
      },
      issues: [
        {
          severity: "error",
          category: "playbook",
          code: "playbook-not-loaded",
          artifactId: "config",
          location: "config",
          message: `The Playbook "${input.missingPlaybookId}" is not loaded, so this initiative can only be read.`,
          suggestion:
            "Fix the extension that provides this Playbook, then open the initiative again.",
        },
      ],
    };
  }

  let inlineMermaidCount = 0;

  for (const page of input.pages) {
    const artId = `page:${page.slug}`;
    if (!VALID_SLUG_RE.test(page.slug)) {
      issues.push({
        severity: "error",
        category: "page",
        code: "page-invalid-slug",
        artifactId: artId,
        location: artId,
        message: `Invalid page slug "${page.slug}".`,
      });
    }
    if (!page.title.trim()) {
      issues.push({
        severity: "warning",
        category: "page",
        code: "page-empty-title",
        artifactId: artId,
        location: artId,
        message: `Page "${page.slug}" has an empty title.`,
      });
    }
    if (validPhases.size > 0 && !validPhases.has(page.phase)) {
      issues.push({
        severity: "error",
        category: "page",
        code: "page-invalid-phase",
        artifactId: artId,
        location: artId,
        message: `Page "${page.slug}" uses phase "${page.phase}" which is not declared by playbook "${input.playbook?.id ?? "unknown"}".`,
      });
    }
    if (!templateIds.has(page.docType)) {
      issues.push({
        severity: "warning",
        category: "template",
        code: "page-unknown-template",
        artifactId: artId,
        location: artId,
        message: `Page "${page.slug}" references unknown template "${page.docType}".`,
      });
    }
    if (page.parentSlug && !pageSlugs.has(page.parentSlug)) {
      issues.push({
        severity: "error",
        category: "reference",
        code: "page-missing-parent",
        artifactId: artId,
        location: artId,
        message: `Page "${page.slug}" has missing parentSlug "${page.parentSlug}".`,
      });
    }
    for (const dep of page.dependsOn ?? []) {
      const slug = dep.startsWith("page:") ? dep.slice(5) : dep;
      if (!pageSlugs.has(slug) && !dep.startsWith("record:")) {
        // Also allow matching any record ID in registered collections
        const matchesRecord = Object.values(input.records ?? {}).some((list) =>
          list.some((r) => r.id === dep || `${r.collection}:${r.id}` === dep),
        );
        if (!matchesRecord) {
          issues.push({
            severity: "error",
            category: "reference",
            code: "page-missing-dependency",
            artifactId: artId,
            location: artId,
            message: `Page "${page.slug}" dependsOn missing target "${dep}".`,
            suggestion:
              "Update dependsOn to an existing page slug or record ID.",
          });
        }
      }
    }

    const scanned = scanPageMarkdown(page.body);
    inlineMermaidCount += scanned.mermaidBlocks.length;
    if (scanned.unclosedFenceLine !== null) {
      issues.push({
        severity: "error",
        category: "page",
        code: "page-unclosed-code-fence",
        artifactId: artId,
        location: `${artId}:L${scanned.unclosedFenceLine}`,
        message: `Page "${page.slug}" has an unclosed fenced code block starting at line ${scanned.unclosedFenceLine}.`,
      });
    }
    for (const link of scanned.pageLinks) {
      if (!pageSlugs.has(link.slug)) {
        issues.push({
          severity: "error",
          category: "reference",
          code: "page-broken-link",
          artifactId: artId,
          location: `${artId}:L${link.line}`,
          message: `Page "${page.slug}" links to missing page "page:${link.slug}".`,
        });
      }
    }
    for (const mb of scanned.mermaidBlocks) {
      for (const m of mb.code.matchAll(MERMAID_PAGE_LINK_RE)) {
        const targetSlug = m[1];
        if (targetSlug && !pageSlugs.has(targetSlug)) {
          issues.push({
            severity: "error",
            category: "reference",
            code: "mermaid-broken-link",
            artifactId: artId,
            location: `${artId}:L${mb.startLine}`,
            message: `Inline Mermaid block in "${page.slug}" links to missing page "page:${targetSlug}".`,
          });
        }
      }
    }
  }

  // Page parent cycles
  const pageBySlug = new Map(input.pages.map((p) => [p.slug, p]));
  for (const cycle of detectDirectedCycles(
    input.pages.map((p) => p.slug),
    (slug) => {
      const parent = pageBySlug.get(slug)?.parentSlug;
      return parent && pageBySlug.has(parent) ? [parent] : [];
    },
  )) {
    const first = cycle[0] ?? "";
    issues.push({
      severity: "error",
      category: "reference",
      code: "page-parent-cycle",
      artifactId: `page:${first}`,
      location: `page:${first}`,
      message: `Circular page parent chain detected: ${cycle.join(" -> ")}.`,
    });
  }

  // Page dependency cycles
  for (const cycle of detectDirectedCycles(
    input.pages.map((p) => p.slug),
    (slug) =>
      (pageBySlug.get(slug)?.dependsOn ?? []).filter((d) => pageBySlug.has(d)),
  )) {
    const first = cycle[0] ?? "";
    issues.push({
      severity: "error",
      category: "reference",
      code: "page-dependency-cycle",
      artifactId: `page:${first}`,
      location: `page:${first}`,
      message: `Circular page dependsOn chain detected: ${cycle.join(" -> ")}.`,
    });
  }

  // Orphaned open comments on deleted pages
  for (const comment of input.comments ?? []) {
    if (comment.status === "resolved") continue;
    if (comment.target.kind === "page") {
      const id = comment.target.id;
      if (
        !pageSlugs.has(id) &&
        !validPhases.has(id) &&
        id !== "impact-report" &&
        !id.includes(":") &&
        !id.startsWith("ws-")
      ) {
        issues.push({
          severity: "warning",
          category: "comment",
          code: "comment-orphaned-target",
          artifactId: `comment:${comment.id}`,
          location: `comment:${comment.id}`,
          message: `Open comment "${comment.id}" targets missing page "${id}".`,
        });
      }
    }
  }

  // Mermaid parser failures reported by infrastructure validator
  for (const fail of input.mermaidFailures ?? []) {
    issues.push({
      severity: "error",
      category: "page",
      code: "mermaid-syntax",
      artifactId: fail.artifactId,
      location: fail.location,
      message: `Mermaid syntax error: ${fail.message}`,
    });
  }

  // Playbook / Extension validators
  for (const validator of input.extraValidators ?? []) {
    issues.push(...validator(input));
  }

  const recordCount = Object.values(input.records ?? {}).reduce(
    (sum, list) => sum + list.length,
    0,
  );
  const errorCount = issues.filter((i) => i.severity === "error").length;
  const warningCount = issues.filter((i) => i.severity === "warning").length;

  return {
    valid: errorCount === 0,
    checkedAt,
    summary: {
      pageCount: input.pages.length,
      recordCount,
      inlineMermaidCount,
      errorCount,
      warningCount,
    },
    issues,
  };
}
