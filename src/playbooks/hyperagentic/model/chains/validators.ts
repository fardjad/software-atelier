import {
  type PlaybookValidator,
  parsePlaceholder,
  placeholderText,
  recordArtifactId,
  type ValidationIssue,
} from "../../../../model/index.ts";
import { type Decision, isOver } from "../decisions/index.ts";
import type { ExecutablePlan } from "../plans/index.ts";
import type { Chain, DeclarativeSvgSpec, Diagram } from "./schemas.ts";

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

export function validateDeclarativeSvgSpec(
  diagramId: string,
  spec: DeclarativeSvgSpec,
): readonly ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const artId = `record:diagrams:${diagramId}`;
  const { width: vw, height: vh } = spec.viewBox;

  if (vw <= 0 || vh <= 0) {
    issues.push({
      severity: "error",
      category: "diagram",
      code: "diagram-svg-invalid-viewbox",
      artifactId: artId,
      location: artId,
      message: `Diagram "${diagramId}" has invalid viewBox (${vw}x${vh}).`,
    });
  }

  const nodeIds = new Set<string>();
  for (const node of spec.nodes) {
    if (nodeIds.has(node.id)) {
      issues.push({
        severity: "error",
        category: "diagram",
        code: "diagram-svg-duplicate-id",
        artifactId: artId,
        location: `${artId}:${node.id}`,
        message: `Duplicate SVG node id "${node.id}" in diagram "${diagramId}".`,
      });
    }
    nodeIds.add(node.id);
    if (node.width <= 0 || node.height <= 0) {
      issues.push({
        severity: "error",
        category: "diagram",
        code: "diagram-svg-invalid-geometry",
        artifactId: artId,
        location: `${artId}:${node.id}`,
        message: `Node "${node.id}" has non-positive size.`,
      });
    }
    if (
      node.x < 0 ||
      node.y < 0 ||
      node.x + node.width > vw ||
      node.y + node.height > vh
    ) {
      issues.push({
        severity: "warning",
        category: "diagram",
        code: "diagram-svg-out-of-bounds",
        artifactId: artId,
        location: `${artId}:${node.id}`,
        message: `Node "${node.id}" extends outside viewBox (${vw}x${vh}).`,
      });
    }
    const labelEst = node.label.length * 7.0 + 20;
    const subEst = (node.subtitle ?? "").length * 5.6 + 20;
    if (Math.max(labelEst, subEst) > node.width * 1.15) {
      issues.push({
        severity: "warning",
        category: "diagram",
        code: "diagram-svg-text-overflow",
        artifactId: artId,
        location: `${artId}:${node.id}`,
        message: `Node "${node.id}" label/subtitle likely overflows its ${node.width}px width.`,
      });
    }
  }

  for (let i = 0; i < spec.nodes.length; i++) {
    for (let j = i + 1; j < spec.nodes.length; j++) {
      const a = spec.nodes[i];
      const b = spec.nodes[j];
      if (a && b && rectsOverlap(a, b)) {
        issues.push({
          severity: "warning",
          category: "diagram",
          code: "diagram-svg-overlapping-nodes",
          artifactId: artId,
          location: `${artId}:${a.id}`,
          message: `Nodes "${a.id}" and "${b.id}" overlap in diagram "${diagramId}".`,
        });
      }
    }
  }

  for (const edge of spec.edges) {
    if (edge.from === edge.to) {
      issues.push({
        severity: "warning",
        category: "diagram",
        code: "diagram-svg-self-edge",
        artifactId: artId,
        location: `${artId}:${edge.id}`,
        message: `Edge "${edge.id}" connects node "${edge.from}" to itself.`,
      });
    }
    if (!nodeIds.has(edge.from) || !nodeIds.has(edge.to)) {
      issues.push({
        severity: "error",
        category: "diagram",
        code: "diagram-svg-dangling-edge",
        artifactId: artId,
        location: `${artId}:${edge.id}`,
        message: `Edge "${edge.id}" references missing node (${edge.from} -> ${edge.to}).`,
      });
    }
  }

  return issues;
}

export const validateDiagramsAndEmbeds: PlaybookValidator = (input) => {
  const issues: ValidationIssue[] = [];
  const diagramRecs = input.records?.diagrams ?? [];
  const diagramIds = new Set(diagramRecs.map((r) => r.id));
  const questionIds = new Set(
    (input.records?.questions ?? []).map((r) => r.id),
  );

  for (const rec of diagramRecs) {
    const diag = rec.data as unknown as Diagram;
    if (diag.kind === "svg-declarative" && diag.svgSpec) {
      issues.push(...validateDeclarativeSvgSpec(rec.id, diag.svgSpec));
    } else if (diag.kind === "mermaid" && !diag.mermaidSource?.trim()) {
      issues.push({
        severity: "error",
        category: "diagram",
        code: "diagram-missing-source",
        artifactId: `record:diagrams:${rec.id}`,
        location: `record:diagrams:${rec.id}`,
        message: `Mermaid diagram "${rec.id}" has empty mermaidSource.`,
      });
    }
  }

  for (const page of input.pages) {
    let inFence = false;
    const lines = page.body.split("\n");
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i] ?? "";
      if (/^\s*```/.test(line)) {
        inFence = !inFence;
        continue;
      }
      if (inFence) continue;
      const placeholder = parsePlaceholder(line);
      if (
        placeholder?.playbook === "hyperagentic" &&
        placeholder.kind === "question" &&
        !questionIds.has(placeholder.id)
      ) {
        issues.push({
          severity: "error",
          category: "reference",
          code: "page-broken-question-embed",
          artifactId: `page:${page.slug}`,
          location: `page:${page.slug}:L${i + 1}`,
          message: `Page "${page.slug}" shows a question that does not exist: ${placeholderText(placeholder)}.`,
        });
      }
      if (
        placeholder?.playbook === "hyperagentic" &&
        placeholder.kind === "diagram" &&
        !diagramIds.has(placeholder.id)
      ) {
        issues.push({
          severity: "error",
          category: "reference",
          code: "page-broken-diagram-embed",
          artifactId: `page:${page.slug}`,
          location: `page:${page.slug}:L${i + 1}`,
          message: `Page "${page.slug}" shows a diagram that does not exist: ${placeholderText(placeholder)}.`,
        });
      }
    }
  }

  return issues;
};

export const validateChainLinks: PlaybookValidator = (input) => {
  const known = new Set([
    ...input.pages.map((p) => p.slug),
    ...(input.iterations ?? []).flatMap((it) =>
      Object.values(it.pagesByPhase).flatMap((list) => list.map((p) => p.slug)),
    ),
  ]);
  const warning = (
    code: string,
    artifactId: string,
    message: string,
    suggestion: string,
    location = artifactId,
  ): ValidationIssue => ({
    severity: "warning",
    category: "reference",
    code,
    artifactId,
    location,
    message,
    suggestion,
  });
  const missing = (
    slugs: readonly string[] | undefined,
    artifactId: string,
    what: string,
    field: string,
    location?: string,
  ) =>
    (slugs ?? [])
      .filter((slug) => !known.has(slug))
      .map((slug) =>
        warning(
          "chain-missing-page",
          artifactId,
          `${what} names the page "${slug}", which does not exist.`,
          `Correct the slug in \`${field}\`, or remove it.`,
          location,
        ),
      );

  const plans = (input.records?.plan ?? []).flatMap((rec) => {
    const { title, steps } = rec.data as unknown as ExecutablePlan;
    const artifactId = recordArtifactId("plan", rec.id);
    const hasWork = steps.some((s) => s.status !== "done");
    return [
      ...steps.flatMap((s) =>
        missing(
          s.carriesOut,
          artifactId,
          `Step "${s.title}"`,
          "carriesOut",
          `${artifactId}:${s.id}`,
        ),
      ),
      ...(hasWork && !steps.some((s) => s.carriesOut?.length)
        ? [
            warning(
              "plan-names-no-page",
              artifactId,
              `Plan "${title}" has unfinished steps, but none of its steps says which page it carries out.`,
              "Name the pages in `carriesOut` of the steps, usually the problems that they solve.",
            ),
          ]
        : []),
    ];
  });
  const decisions = (input.records?.decisions ?? []).flatMap((rec) => {
    const decision = rec.data as unknown as Decision;
    const { title, problems, noWork } = decision;
    if (isOver(decision)) return [];
    const artifactId = recordArtifactId("decisions", rec.id);
    return [
      ...missing(problems, artifactId, `Decision "${title}"`, "problems"),
      ...(noWork && !problems?.length
        ? [
            warning(
              "no-work-without-problem",
              artifactId,
              `Decision "${title}" says that no work is needed, but not for which problem.`,
              "Name the problems in `problems`, or remove `noWork`.",
            ),
          ]
        : []),
    ];
  });
  const chains = (input.records?.chains ?? []).flatMap((rec) =>
    missing(
      [(rec.data as unknown as Chain).problem],
      recordArtifactId("chains", rec.id),
      `The record "${rec.id}"`,
      "problem",
    ),
  );
  return [...plans, ...decisions, ...chains];
};
