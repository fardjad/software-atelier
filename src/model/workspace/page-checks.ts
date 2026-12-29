import type { CollectionRecordsMap } from "./collections.ts";
import {
  type Iteration,
  listIterationPages,
  type Page,
  type PhaseId,
} from "./initiative.ts";
import type { WorkspacePlaybook } from "./playbook.ts";
import type { PageTemplate } from "./templates.ts";
import type { ExtractedMermaidBlock, ValidationIssue } from "./validation.ts";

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
  pages: readonly Page[],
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

/** What the checks of pages and records read. */
export interface PageCheckInput {
  readonly pages: readonly Page[];
  readonly templates: readonly PageTemplate[];
  readonly playbook?: Pick<WorkspacePlaybook, "id" | "phases" | "templates">;
  readonly records?: CollectionRecordsMap;
  /** Closed iterations, whose pages can still be linked to. */
  readonly iterations?: readonly Iteration[];
}

/** Checks the slugs, titles, phases, types, links, and Mermaid links of pages. */
export function checkPages(input: PageCheckInput): {
  readonly issues: readonly ValidationIssue[];
  readonly inlineMermaidCount: number;
} {
  const issues: ValidationIssue[] = [];
  const validPhases = new Set<PhaseId>(
    (input.playbook?.phases ?? []).map((p) => p.id),
  );
  const templateIds = new Set<string>([
    "note",
    ...input.templates.map((t) => t.id),
    ...(input.playbook?.templates ?? []).map((t) => t.id),
  ]);

  // A link to a page that is in an iteration opens it there.
  const knownSlugs = new Set([
    ...input.pages.map((p) => p.slug),
    ...(input.iterations ?? []).flatMap((it) =>
      listIterationPages(it).map((p) => p.slug),
    ),
  ]);
  const seenSlugs = new Set<string>();
  for (const p of input.pages) {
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
    if (!templateIds.has(page.pageType)) {
      issues.push({
        severity: "warning",
        category: "template",
        code: "page-unknown-template",
        artifactId: artId,
        location: artId,
        message: `Page "${page.slug}" references unknown template "${page.pageType}".`,
      });
    }
    if (page.parentSlug && !knownSlugs.has(page.parentSlug)) {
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
      if (!knownSlugs.has(slug) && !dep.startsWith("record:")) {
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
      if (!knownSlugs.has(link.slug)) {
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
        if (targetSlug && !knownSlugs.has(targetSlug)) {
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

  return { issues, inlineMermaidCount };
}
