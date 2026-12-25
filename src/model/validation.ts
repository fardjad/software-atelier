import type { Decision } from "./decisions.ts";
import {
  type ArtifactId,
  diagramArtifactId,
  pageArtifactId,
} from "./dependencies.ts";
import type { DeclarativeSvgSpec, Diagram } from "./diagrams.ts";
import type { DocumentTemplate } from "./templates.ts";
import {
  ALL_PHASES,
  type Comment,
  type PageDocument,
  type Question,
} from "./workspace.ts";

export type ValidationSeverity = "error" | "warning";

export type ValidationCategory =
  | "page"
  | "diagram"
  | "reference"
  | "template"
  | "comment";

export type ValidationCode =
  | "page-invalid-slug"
  | "comment-orphaned-target"
  | "page-duplicate-slug"
  | "page-empty-title"
  | "page-empty-body"
  | "page-invalid-phase"
  | "page-invalid-status"
  | "page-unknown-template"
  | "page-missing-parent"
  | "page-parent-cycle"
  | "page-missing-dependency"
  | "page-dependency-cycle"
  | "page-unclosed-code-fence"
  | "page-broken-link"
  | "page-broken-diagram-embed"
  | "decision-missing-dependency"
  | "decision-dependency-cycle"
  | "diagram-duplicate-id"
  | "diagram-empty-title"
  | "diagram-invalid-phase"
  | "diagram-missing-source"
  | "diagram-mermaid-syntax"
  | "diagram-mermaid-broken-link"
  | "diagram-svg-invalid-viewbox"
  | "diagram-svg-duplicate-id"
  | "diagram-svg-invalid-geometry"
  | "diagram-svg-out-of-bounds"
  | "diagram-svg-dangling-edge"
  | "diagram-svg-self-edge"
  | "diagram-svg-overlapping-nodes"
  | "diagram-svg-text-overflow";

export interface ValidationIssue {
  readonly severity: ValidationSeverity;
  readonly category: ValidationCategory;
  readonly code: ValidationCode;
  readonly artifactId: ArtifactId;
  readonly location: string;
  readonly message: string;
  readonly suggestion?: string;
}

export interface ExtractedMermaidBlock {
  readonly artifactId: ArtifactId;
  readonly location: string;
  readonly source: string;
  readonly line: number;
  readonly blockIndex: number;
}

export interface MermaidParseFailure {
  readonly artifactId: ArtifactId;
  readonly location: string;
  readonly message: string;
}

export interface WorkspaceValidationInput {
  readonly pages: readonly PageDocument[];
  readonly diagrams: readonly Diagram[];
  readonly templates: readonly DocumentTemplate[];
  readonly decisions?: readonly Decision[];
  readonly comments?: readonly Comment[];
  readonly questions?: readonly Question[];
  readonly mermaidFailures?: readonly MermaidParseFailure[];
}

export interface WorkspaceValidationSummary {
  readonly pageCount: number;
  readonly diagramCount: number;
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
const VALID_PHASES = new Set<string>(ALL_PHASES);
const DIAGRAM_EMBED_RE = /^\[\[diagram:([a-zA-Z0-9._-]+)\]\]$/;
const PAGE_LINK_RE = /\]\((?:page:|#page:)([a-zA-Z0-9._-]+)\)/g;
const MERMAID_PAGE_LINK_RE = /(?:page:|#page:)([a-zA-Z0-9._-]+)/g;

interface MarkdownScanResult {
  readonly unclosedFenceLine: number | null;
  readonly mermaidBlocks: readonly {
    readonly source: string;
    readonly line: number;
    readonly blockIndex: number;
  }[];
  readonly diagramEmbeds: readonly {
    readonly id: string;
    readonly line: number;
  }[];
  readonly pageLinks: readonly {
    readonly slug: string;
    readonly line: number;
  }[];
}

function scanPageMarkdown(body: string): MarkdownScanResult {
  const lines = body.split("\n");
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;
  let fenceStartLine = 0;
  let isMermaidFence = false;
  let mermaidLines: string[] = [];
  let mermaidIndex = 0;

  const mermaidBlocks: { source: string; line: number; blockIndex: number }[] =
    [];
  const diagramEmbeds: { id: string; line: number }[] = [];
  const pageLinks: { slug: string; line: number }[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    const lineNo = i + 1;

    if (!inFence) {
      const openMatch = line.match(/^\s*(`{3,}|~{3,})(.*)$/);
      if (openMatch?.[1]) {
        inFence = true;
        fenceChar = openMatch[1][0] ?? "`";
        fenceLen = openMatch[1].length;
        fenceStartLine = lineNo;
        const info =
          (openMatch[2] ?? "").trim().split(/\s+/)[0]?.toLowerCase() ?? "";
        isMermaidFence = info === "mermaid";
        mermaidLines = [];
        continue;
      }

      const embedMatch = line.trim().match(DIAGRAM_EMBED_RE);
      if (embedMatch?.[1]) {
        diagramEmbeds.push({ id: embedMatch[1], line: lineNo });
      }

      for (const linkMatch of line.matchAll(PAGE_LINK_RE)) {
        if (linkMatch[1]) {
          pageLinks.push({ slug: linkMatch[1], line: lineNo });
        }
      }
    } else {
      const closeRe = new RegExp(
        `^\\s*${fenceChar === "`" ? "`" : "~"}{${fenceLen},}\\s*$`,
      );
      if (closeRe.test(line)) {
        if (isMermaidFence) {
          mermaidIndex += 1;
          mermaidBlocks.push({
            source: mermaidLines.join("\n").trim(),
            line: fenceStartLine,
            blockIndex: mermaidIndex,
          });
        }
        inFence = false;
        isMermaidFence = false;
        mermaidLines = [];
      } else if (isMermaidFence) {
        mermaidLines.push(line);
      }
    }
  }

  return {
    unclosedFenceLine: inFence ? fenceStartLine : null,
    mermaidBlocks,
    diagramEmbeds,
    pageLinks,
  };
}

/**
 * Extracts every Mermaid diagram source across standalone diagrams and inline page fences
 * so infrastructure adapters (e.g. headless Mermaid parser) can parse-check them all.
 */
export function extractMermaidBlocks(
  pages: readonly PageDocument[],
  diagrams: readonly Diagram[],
): readonly ExtractedMermaidBlock[] {
  const blocks: ExtractedMermaidBlock[] = [];

  for (const diagram of diagrams) {
    if (diagram.kind === "mermaid" && diagram.mermaidSource?.trim()) {
      blocks.push({
        artifactId: diagramArtifactId(diagram.id),
        location: `diagram:${diagram.id}`,
        source: diagram.mermaidSource.trim(),
        line: 1,
        blockIndex: 1,
      });
    }
  }

  for (const page of pages) {
    const scanned = scanPageMarkdown(page.body);
    for (const block of scanned.mermaidBlocks) {
      if (block.source) {
        blocks.push({
          artifactId: pageArtifactId(page.slug),
          location: `page:${page.slug}#mermaid-${block.blockIndex} (line ${block.line})`,
          source: block.source,
          line: block.line,
          blockIndex: block.blockIndex,
        });
      }
    }
  }

  return blocks;
}

function rectsOverlap(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
): boolean {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  );
}

/**
 * Pure structural, geometric, and referential validation for a single declarative SVG spec.
 */
export function validateDeclarativeSvgSpec(
  diagramId: string,
  spec: DeclarativeSvgSpec,
): readonly ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const artifactId = diagramArtifactId(diagramId);

  const vw = spec.viewBox?.width ?? 0;
  const vh = spec.viewBox?.height ?? 0;
  const validViewBox =
    Number.isFinite(vw) && Number.isFinite(vh) && vw > 0 && vh > 0;
  if (!validViewBox) {
    issues.push({
      severity: "error",
      category: "diagram",
      code: "diagram-svg-invalid-viewbox",
      artifactId,
      location: `diagram:${diagramId}`,
      message: `Declarative SVG viewBox dimensions must be positive numbers (got ${vw}×${vh}).`,
    });
  }

  const seenIds = new Set<string>();
  const nodeIds = new Set<string>();

  for (const reg of spec.regions) {
    if (seenIds.has(reg.id)) {
      issues.push({
        severity: "error",
        category: "diagram",
        code: "diagram-svg-duplicate-id",
        artifactId,
        location: `diagram:${diagramId}:${reg.id}`,
        message: `Duplicate SVG element id "${reg.id}" in regions/nodes/edges.`,
      });
    }
    seenIds.add(reg.id);

    if (
      !Number.isFinite(reg.x) ||
      !Number.isFinite(reg.y) ||
      !Number.isFinite(reg.width) ||
      !Number.isFinite(reg.height) ||
      reg.width <= 0 ||
      reg.height <= 0
    ) {
      issues.push({
        severity: "error",
        category: "diagram",
        code: "diagram-svg-invalid-geometry",
        artifactId,
        location: `diagram:${diagramId}:${reg.id}`,
        message: `Region "${reg.id}" has non-positive or non-finite geometry (${reg.x}, ${reg.y}, ${reg.width}×${reg.height}).`,
      });
    } else if (
      validViewBox &&
      (reg.x < 0 ||
        reg.y < 0 ||
        reg.x + reg.width > vw ||
        reg.y + reg.height > vh)
    ) {
      issues.push({
        severity: "warning",
        category: "diagram",
        code: "diagram-svg-out-of-bounds",
        artifactId,
        location: `diagram:${diagramId}:${reg.id}`,
        message: `Region "${reg.id}" (${reg.x}..${reg.x + reg.width}, ${reg.y}..${reg.y + reg.height}) extends outside viewBox (${vw}×${vh}).`,
        suggestion:
          "Expand viewBox or adjust region coordinates so nothing is clipped.",
      });
    }
  }

  for (const node of spec.nodes) {
    if (seenIds.has(node.id)) {
      issues.push({
        severity: "error",
        category: "diagram",
        code: "diagram-svg-duplicate-id",
        artifactId,
        location: `diagram:${diagramId}:${node.id}`,
        message: `Duplicate SVG element id "${node.id}".`,
      });
    }
    seenIds.add(node.id);
    nodeIds.add(node.id);

    if (
      !Number.isFinite(node.x) ||
      !Number.isFinite(node.y) ||
      !Number.isFinite(node.width) ||
      !Number.isFinite(node.height) ||
      node.width <= 0 ||
      node.height <= 0
    ) {
      issues.push({
        severity: "error",
        category: "diagram",
        code: "diagram-svg-invalid-geometry",
        artifactId,
        location: `diagram:${diagramId}:${node.id}`,
        message: `Node "${node.id}" has non-positive or non-finite geometry (${node.x}, ${node.y}, ${node.width}×${node.height}).`,
      });
      continue;
    }

    if (
      validViewBox &&
      (node.x < 0 ||
        node.y < 0 ||
        node.x + node.width > vw ||
        node.y + node.height > vh)
    ) {
      issues.push({
        severity: "warning",
        category: "diagram",
        code: "diagram-svg-out-of-bounds",
        artifactId,
        location: `diagram:${diagramId}:${node.id}`,
        message: `Node "${node.id}" (${node.x}..${node.x + node.width}, ${node.y}..${node.y + node.height}) extends outside viewBox (${vw}×${vh}).`,
        suggestion: "Expand viewBox or reposition the node inside bounds.",
      });
    }

    // Approximate horizontal text fit (DiagramCanvas renders label at 13px bold ~7.6px/char, subtitle at 11px ~6.2px/char).
    const estimatedLabelWidth = node.label.length * 7.6 + 16;
    const estimatedSubtitleWidth = node.subtitle
      ? node.subtitle.length * 6.2 + 16
      : 0;
    const requiredWidth = Math.max(estimatedLabelWidth, estimatedSubtitleWidth);
    if (requiredWidth > node.width * 1.15) {
      issues.push({
        severity: "warning",
        category: "diagram",
        code: "diagram-svg-text-overflow",
        artifactId,
        location: `diagram:${diagramId}:${node.id}`,
        message: `Node "${node.id}" label/subtitle likely overflows its ${node.width}px width (estimated ~${Math.ceil(requiredWidth)}px needed).`,
        suggestion: "Widen the node or shorten the label/subtitle.",
      });
    }
  }

  // Pairwise node overlap check
  for (let i = 0; i < spec.nodes.length; i++) {
    const a = spec.nodes[i];
    if (!a || a.width <= 0 || a.height <= 0) continue;
    for (let j = i + 1; j < spec.nodes.length; j++) {
      const b = spec.nodes[j];
      if (!b || b.width <= 0 || b.height <= 0) continue;
      if (rectsOverlap(a, b)) {
        issues.push({
          severity: "warning",
          category: "diagram",
          code: "diagram-svg-overlapping-nodes",
          artifactId,
          location: `diagram:${diagramId}:${a.id}`,
          message: `Nodes "${a.id}" and "${b.id}" overlap in layout geometry.`,
          suggestion:
            "Separate node coordinates so boxes and labels remain legible.",
        });
      }
    }
  }

  for (const edge of spec.edges) {
    if (seenIds.has(edge.id)) {
      issues.push({
        severity: "error",
        category: "diagram",
        code: "diagram-svg-duplicate-id",
        artifactId,
        location: `diagram:${diagramId}:${edge.id}`,
        message: `Duplicate SVG element id "${edge.id}".`,
      });
    }
    seenIds.add(edge.id);

    if (!nodeIds.has(edge.from)) {
      issues.push({
        severity: "error",
        category: "diagram",
        code: "diagram-svg-dangling-edge",
        artifactId,
        location: `diagram:${diagramId}:${edge.id}`,
        message: `Edge "${edge.id}" references missing source node "${edge.from}".`,
      });
    }
    if (!nodeIds.has(edge.to)) {
      issues.push({
        severity: "error",
        category: "diagram",
        code: "diagram-svg-dangling-edge",
        artifactId,
        location: `diagram:${diagramId}:${edge.id}`,
        message: `Edge "${edge.id}" references missing target node "${edge.to}".`,
      });
    }
    if (edge.from === edge.to && nodeIds.has(edge.from)) {
      issues.push({
        severity: "warning",
        category: "diagram",
        code: "diagram-svg-self-edge",
        artifactId,
        location: `diagram:${diagramId}:${edge.id}`,
        message: `Edge "${edge.id}" connects node "${edge.from}" to itself, which renders as a zero-length line.`,
      });
    }
  }

  return issues;
}

/**
 * Validates a single diagram record's intrinsic structure (without cross-workspace link checks).
 */
export function validateSingleDiagram(
  diagram: Diagram,
): readonly ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const artifactId = diagramArtifactId(diagram.id);

  if (!diagram.title.trim()) {
    issues.push({
      severity: "error",
      category: "diagram",
      code: "diagram-empty-title",
      artifactId,
      location: `diagram:${diagram.id}`,
      message: `Diagram "${diagram.id}" has an empty title.`,
    });
  }

  if (!VALID_PHASES.has(diagram.phase)) {
    issues.push({
      severity: "error",
      category: "diagram",
      code: "diagram-invalid-phase",
      artifactId,
      location: `diagram:${diagram.id}`,
      message: `Diagram "${diagram.id}" has unknown phase "${String(diagram.phase)}".`,
    });
  }

  if (diagram.kind === "mermaid") {
    if (!diagram.mermaidSource?.trim()) {
      issues.push({
        severity: "error",
        category: "diagram",
        code: "diagram-missing-source",
        artifactId,
        location: `diagram:${diagram.id}`,
        message: `Mermaid diagram "${diagram.id}" is missing mermaidSource.`,
      });
    }
  } else if (diagram.kind === "svg-declarative") {
    if (!diagram.svgSpec) {
      issues.push({
        severity: "error",
        category: "diagram",
        code: "diagram-missing-source",
        artifactId,
        location: `diagram:${diagram.id}`,
        message: `Declarative SVG diagram "${diagram.id}" is missing svgSpec.`,
      });
    } else {
      issues.push(...validateDeclarativeSvgSpec(diagram.id, diagram.svgSpec));
    }
  }

  return issues;
}

function detectDirectedCycles(
  nodes: readonly string[],
  getDeps: (id: string) => readonly string[],
): readonly (readonly string[])[] {
  const visited = new Set<string>();
  const stack = new Set<string>();
  const path: string[] = [];
  const cycles: string[][] = [];
  const seenCycleKeys = new Set<string>();

  const visit = (id: string) => {
    if (stack.has(id)) {
      const start = path.indexOf(id);
      if (start >= 0) {
        const cycle = [...path.slice(start), id];
        const key = [...new Set(cycle)].sort().join("->");
        if (!seenCycleKeys.has(key)) {
          seenCycleKeys.add(key);
          cycles.push(cycle);
        }
      }
      return;
    }
    if (visited.has(id)) return;
    visited.add(id);
    stack.add(id);
    path.push(id);
    for (const dep of getDeps(id)) {
      visit(dep);
    }
    path.pop();
    stack.delete(id);
  };

  for (const id of nodes) {
    visit(id);
  }
  return cycles;
}

/**
 * Pure, runtime-agnostic workspace integrity & diagram validator.
 * Infrastructure adapters may pass `mermaidFailures` from the real Mermaid parser.
 */
export function evaluateWorkspaceValidation(
  input: WorkspaceValidationInput,
  checkedAt = new Date().toISOString(),
): WorkspaceValidationReport {
  const issues: ValidationIssue[] = [];

  const templateIds = new Set(input.templates.map((t) => t.id));
  const pageBySlug = new Map<string, PageDocument>();
  const diagramById = new Map<string, Diagram>();

  // 1. Collect page slugs & detect duplicates
  for (const page of input.pages) {
    const artifactId = pageArtifactId(page.slug);
    if (!VALID_SLUG_RE.test(page.slug)) {
      issues.push({
        severity: "error",
        category: "page",
        code: "page-invalid-slug",
        artifactId,
        location: `page:${page.slug}`,
        message: `Page slug "${page.slug}" contains invalid characters (allowed: letters, digits, ".", "_", "-").`,
      });
    }
    if (pageBySlug.has(page.slug)) {
      issues.push({
        severity: "error",
        category: "page",
        code: "page-duplicate-slug",
        artifactId,
        location: `page:${page.slug}`,
        message: `Duplicate page slug "${page.slug}".`,
      });
    } else {
      pageBySlug.set(page.slug, page);
    }
  }

  // 2. Collect diagram IDs & validate intrinsic diagram structure
  for (const diagram of input.diagrams) {
    const artifactId = diagramArtifactId(diagram.id);
    if (diagramById.has(diagram.id)) {
      issues.push({
        severity: "error",
        category: "diagram",
        code: "diagram-duplicate-id",
        artifactId,
        location: `diagram:${diagram.id}`,
        message: `Duplicate diagram id "${diagram.id}".`,
      });
    } else {
      diagramById.set(diagram.id, diagram);
    }

    issues.push(...validateSingleDiagram(diagram));

    // Check Mermaid click/href page links inside standalone diagrams
    if (diagram.kind === "mermaid" && diagram.mermaidSource) {
      for (const m of diagram.mermaidSource.matchAll(MERMAID_PAGE_LINK_RE)) {
        const targetSlug = m[1];
        if (targetSlug && !pageBySlug.has(targetSlug)) {
          issues.push({
            severity: "error",
            category: "reference",
            code: "diagram-mermaid-broken-link",
            artifactId,
            location: `diagram:${diagram.id}`,
            message: `Mermaid diagram "${diagram.id}" links to non-existent page "${targetSlug}".`,
            suggestion: `Update the page:${targetSlug} link or create the target page.`,
          });
        }
      }
    }
  }

  // 3. Validate pages (metadata, hierarchy, dependencies, markdown structure, links, embeds)
  let inlineMermaidCount = 0;

  for (const page of input.pages) {
    const artifactId = pageArtifactId(page.slug);

    if (!page.title.trim()) {
      issues.push({
        severity: "error",
        category: "page",
        code: "page-empty-title",
        artifactId,
        location: `page:${page.slug}`,
        message: `Page "${page.slug}" has an empty title.`,
      });
    }

    if (!VALID_PHASES.has(page.phase)) {
      issues.push({
        severity: "error",
        category: "page",
        code: "page-invalid-phase",
        artifactId,
        location: `page:${page.slug}`,
        message: `Page "${page.slug}" has invalid phase "${String(page.phase)}".`,
      });
    }


    if (page.docType !== "note" && !templateIds.has(page.docType)) {
      issues.push({
        severity: "warning",
        category: "template",
        code: "page-unknown-template",
        artifactId,
        location: `page:${page.slug}`,
        message: `Page "${page.slug}" references unknown template "${page.docType}" (falls back to note).`,
        suggestion: `Register template "${page.docType}" under .atelier/templates/ or update page docType.`,
      });
    }

    if (!page.body.trim()) {
      issues.push({
        severity: "warning",
        category: "page",
        code: "page-empty-body",
        artifactId,
        location: `page:${page.slug}`,
        message: `Page "${page.slug}" has an empty markdown body.`,
      });
    }

    if (page.parentSlug) {
      if (page.parentSlug === page.slug) {
        issues.push({
          severity: "error",
          category: "page",
          code: "page-parent-cycle",
          artifactId,
          location: `page:${page.slug}`,
          message: `Page "${page.slug}" lists itself as parentSlug.`,
        });
      } else if (!pageBySlug.has(page.parentSlug)) {
        issues.push({
          severity: "error",
          category: "reference",
          code: "page-missing-parent",
          artifactId,
          location: `page:${page.slug}`,
          message: `Page "${page.slug}" references missing parentSlug "${page.parentSlug}".`,
          suggestion:
            "Update parentSlug to an existing page slug or remove it.",
        });
      }
    }

    for (const depSlug of page.dependsOn ?? []) {
      if (depSlug === page.slug) {
        issues.push({
          severity: "error",
          category: "page",
          code: "page-dependency-cycle",
          artifactId,
          location: `page:${page.slug}`,
          message: `Page "${page.slug}" depends on itself.`,
        });
      } else if (!pageBySlug.has(depSlug)) {
        issues.push({
          severity: "error",
          category: "reference",
          code: "page-missing-dependency",
          artifactId,
          location: `page:${page.slug}`,
          message: `Page "${page.slug}" dependsOn missing page "${depSlug}".`,
          suggestion:
            "Update dependsOn to an existing page slug or remove the stale entry.",
        });
      }
    }

    const scanned = scanPageMarkdown(page.body);
    inlineMermaidCount += scanned.mermaidBlocks.length;

    if (scanned.unclosedFenceLine !== null) {
      issues.push({
        severity: "error",
        category: "page",
        code: "page-unclosed-code-fence",
        artifactId,
        location: `page:${page.slug} (line ${scanned.unclosedFenceLine})`,
        message: `Unclosed fenced code block opened at line ${scanned.unclosedFenceLine} in page "${page.slug}".`,
        suggestion: "Close the fenced block with matching backticks or tildes.",
      });
    }

    for (const embed of scanned.diagramEmbeds) {
      if (!diagramById.has(embed.id)) {
        issues.push({
          severity: "error",
          category: "reference",
          code: "page-broken-diagram-embed",
          artifactId,
          location: `page:${page.slug} (line ${embed.line})`,
          message: `Page "${page.slug}" embeds missing diagram "[[diagram:${embed.id}]]".`,
          suggestion: `Create diagram "${embed.id}" or fix the embed ID.`,
        });
      }
    }

    for (const link of scanned.pageLinks) {
      if (!pageBySlug.has(link.slug)) {
        issues.push({
          severity: "error",
          category: "reference",
          code: "page-broken-link",
          artifactId,
          location: `page:${page.slug} (line ${link.line})`,
          message: `Page "${page.slug}" links to missing page "page:${link.slug}".`,
          suggestion: `Fix the link target or create page "${link.slug}".`,
        });
      }
    }

    for (const block of scanned.mermaidBlocks) {
      if (!block.source) {
        issues.push({
          severity: "error",
          category: "diagram",
          code: "diagram-missing-source",
          artifactId,
          location: `page:${page.slug}#mermaid-${block.blockIndex} (line ${block.line})`,
          message: `Empty \`\`\`mermaid block at line ${block.line} in page "${page.slug}".`,
        });
        continue;
      }

      for (const m of block.source.matchAll(MERMAID_PAGE_LINK_RE)) {
        const targetSlug = m[1];
        if (targetSlug && !pageBySlug.has(targetSlug)) {
          issues.push({
            severity: "error",
            category: "reference",
            code: "diagram-mermaid-broken-link",
            artifactId,
            location: `page:${page.slug}#mermaid-${block.blockIndex} (line ${block.line})`,
            message: `Inline Mermaid block in "${page.slug}" links to missing page "page:${targetSlug}".`,
            suggestion: `Update the page:${targetSlug} link inside the Mermaid block.`,
          });
        }
      }
    }
  }

  // 4. Parent hierarchy & explicit dependsOn cycle detection
  const allSlugs = [...pageBySlug.keys()];
  const parentCycles = detectDirectedCycles(allSlugs, (slug) => {
    const parent = pageBySlug.get(slug)?.parentSlug;
    return parent && parent !== slug && pageBySlug.has(parent) ? [parent] : [];
  });
  for (const cycle of parentCycles) {
    const rootSlug = cycle[0];
    if (!rootSlug) continue;
    issues.push({
      severity: "error",
      category: "page",
      code: "page-parent-cycle",
      artifactId: pageArtifactId(rootSlug),
      location: `page:${rootSlug}`,
      message: `Circular parentSlug chain detected: ${cycle.join(" → ")}.`,
    });
  }

  const depCycles = detectDirectedCycles(allSlugs, (slug) =>
    (pageBySlug.get(slug)?.dependsOn ?? []).filter(
      (d) => d !== slug && pageBySlug.has(d),
    ),
  );
  for (const cycle of depCycles) {
    const rootSlug = cycle[0];
    if (!rootSlug) continue;
    issues.push({
      severity: "error",
      category: "page",
      code: "page-dependency-cycle",
      artifactId: pageArtifactId(rootSlug),
      location: `page:${rootSlug}`,
      message: `Circular page dependsOn chain detected: ${cycle.join(" → ")}.`,
    });
  }

  // 5. Decision dependency integrity
  if (input.decisions && input.decisions.length > 0) {
    const decisionById = new Map(input.decisions.map((d) => [d.id, d]));
    for (const dec of input.decisions) {
      for (const depId of dec.dependsOn) {
        if (!decisionById.has(depId)) {
          issues.push({
            severity: "error",
            category: "reference",
            code: "decision-missing-dependency",
            artifactId: `decision:${dec.id}`,
            location: `decision:${dec.id}`,
            message: `Decision "${dec.id}" depends on missing decision "${depId}".`,
          });
        }
      }
    }
    const decCycles = detectDirectedCycles([...decisionById.keys()], (id) =>
      (decisionById.get(id)?.dependsOn ?? []).filter((dep) =>
        decisionById.has(dep),
      ),
    );
    for (const cycle of decCycles) {
      const rootId = cycle[0];
      if (!rootId) continue;
      issues.push({
        severity: "error",
        category: "reference",
        code: "decision-dependency-cycle",
        artifactId: `decision:${rootId}`,
        location: `decision:${rootId}`,
        message: `Circular decision dependency chain detected: ${cycle.join(" → ")}.`,
      });
    }
  }

  // 6. Post-merge orphan-comment validation (dec-storage-validate-orphans)
  if (input.comments && input.comments.length > 0) {
    const questionIds = new Set((input.questions ?? []).map((q) => q.id));
    for (const cmt of input.comments) {
      if (cmt.status === "resolved") continue;
      if (
        cmt.target.kind === "page" &&
        !VALID_PHASES.has(cmt.target.id) &&
        !pageBySlug.has(cmt.target.id)
      ) {
        issues.push({
          severity: "warning",
          category: "comment",
          code: "comment-orphaned-target",
          artifactId: pageArtifactId(cmt.target.id),
          location: `comment:${cmt.id}`,
          message: `Comment "${cmt.id}" targets deleted or missing page "${cmt.target.id}".`,
          suggestion:
            "Resolve or delete the orphaned comment, or re-anchor it to an existing page.",
        });
      } else if (
        cmt.target.kind === "diagram" &&
        !diagramById.has(cmt.target.id)
      ) {
        issues.push({
          severity: "warning",
          category: "comment",
          code: "comment-orphaned-target",
          artifactId: diagramArtifactId(cmt.target.id),
          location: `comment:${cmt.id}`,
          message: `Comment "${cmt.id}" targets deleted or missing diagram "${cmt.target.id}".`,
          suggestion: "Resolve or delete the orphaned comment.",
        });
      } else if (
        cmt.target.kind === "question" &&
        input.questions &&
        !questionIds.has(cmt.target.id)
      ) {
        issues.push({
          severity: "warning",
          category: "comment",
          code: "comment-orphaned-target",
          artifactId: "sources",
          location: `comment:${cmt.id}`,
          message: `Comment "${cmt.id}" targets deleted or missing question "${cmt.target.id}".`,
          suggestion: "Resolve or delete the orphaned comment.",
        });
      }
    }
  }

  // 7. Real Mermaid parser failures supplied by infrastructure adapter
  for (const failure of input.mermaidFailures ?? []) {
    issues.push({
      severity: "error",
      category: "diagram",
      code: "diagram-mermaid-syntax",
      artifactId: failure.artifactId,
      location: failure.location,
      message: `Mermaid syntax error: ${failure.message}`,
      suggestion:
        "Fix the Mermaid diagram syntax so it parses cleanly under Mermaid v11.",
    });
  }

  const errorCount = issues.filter((i) => i.severity === "error").length;
  const warningCount = issues.filter((i) => i.severity === "warning").length;

  return {
    valid: errorCount === 0,
    checkedAt,
    summary: {
      pageCount: input.pages.length,
      diagramCount: input.diagrams.length,
      inlineMermaidCount,
      errorCount,
      warningCount,
    },
    issues,
  };
}
