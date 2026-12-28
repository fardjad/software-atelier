import {
  buildArtifactDependencyGraph,
  detectDirectedCycles,
  isRecordedLink,
  type PlaybookValidator,
  parsePlaceholder,
  placeholderText,
  type RoleCatalog,
  recordArtifactId,
  type ValidationIssue,
} from "../../model/index.ts";
import { artifactsOf } from "./chains.ts";
import { PLAYBOOK_ID } from "./id.ts";
import { overlappingReviews } from "./plan-review.ts";
import type {
  Chain,
  Decision,
  DeclarativeSvgSpec,
  Diagram,
  ExecutablePlan,
} from "./schemas.ts";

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

export const HYPERAGENTIC_VALIDATORS: readonly PlaybookValidator[] = [
  // 1. Validate diagrams collection + the placeholders for diagrams and questions in pages
  (input) => {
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
          placeholder?.playbook === PLAYBOOK_ID &&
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
          placeholder?.playbook === PLAYBOOK_ID &&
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
  },

  // 2. Validate decisions dependsOn references & cycles
  (input) => {
    const issues: ValidationIssue[] = [];
    const decisionRecs = input.records?.decisions ?? [];
    const byId = new Map(
      decisionRecs.map((r) => [r.id, r.data as unknown as Decision]),
    );

    for (const [id, dec] of byId.entries()) {
      for (const dep of dec.dependsOn ?? []) {
        if (!byId.has(dep)) {
          issues.push({
            severity: "error",
            category: "reference",
            code: "decision-missing-dependency",
            artifactId: `record:decisions:${id}`,
            location: `record:decisions:${id}`,
            message: `Decision "${id}" dependsOn missing decision "${dep}".`,
          });
        }
      }
    }

    for (const cycle of detectDirectedCycles(Array.from(byId.keys()), (id) =>
      (byId.get(id)?.dependsOn ?? []).filter((d) => byId.has(d)),
    )) {
      const first = cycle[0] ?? "";
      issues.push({
        severity: "error",
        category: "reference",
        code: "decision-dependency-cycle",
        artifactId: `record:decisions:${first}`,
        location: `record:decisions:${first}`,
        message: `Circular decision dependency chain detected: ${cycle.join(" -> ")}.`,
      });
    }

    return issues;
  },

  // 3. Warn about an accepted decision that no page mentions, unless it only belongs to the past
  (input) => {
    const linked = new Set(
      buildArtifactDependencyGraph(input)
        .edges.filter((e) => isRecordedLink(e) && e.to.startsWith("page:"))
        .map((e) => e.from),
    );
    const closed = new Set(
      (input.iterations ?? []).flatMap((it) => it.collections?.decisions ?? []),
    );
    return (input.records?.decisions ?? []).flatMap(
      ({ id, data }): ValidationIssue[] => {
        const decision = data as unknown as Decision;
        const artifactId = recordArtifactId("decisions", id);
        if (
          decision.status !== "accepted" ||
          decision.affectsNoPage ||
          linked.has(artifactId) ||
          closed.has(id)
        ) {
          return [];
        }
        return [
          {
            severity: "warning",
            category: "reference",
            code: "decision-without-page",
            artifactId,
            location: artifactId,
            message: `No page links to the accepted decision "${id}".`,
            suggestion:
              "Link it with `atelier hyperagentic incorporate-decision`, or save it with `affectsNoPage: true` and say why in the rationale.",
          },
        ];
      },
    );
  },

  // Warn when something that still applies builds on a replaced decision
  (input) => {
    const decisions = input.records?.decisions ?? [];
    const dataOf = (id: string) =>
      decisions.find((r) => recordArtifactId("decisions", r.id) === id)
        ?.data as unknown as Decision | undefined;
    return buildArtifactDependencyGraph(input).edges.flatMap(
      ({ from, to, kind }): ValidationIssue[] => {
        const old = dataOf(from);
        const isPage = to.startsWith("page:");
        if (kind !== "explicit" || old?.status !== "replaced") return [];
        if (!isPage && dataOf(to)?.status !== "accepted") return [];
        const by = old.replacement?.by;
        return [
          {
            severity: "warning",
            category: "reference",
            code: "builds-on-replaced-decision",
            artifactId: to,
            location: to,
            message: `${isPage ? "A page" : "A decision"} depends on "${old.title}", which no longer applies.`,
            suggestion: by
              ? `Check it against ${by.join(", ")}, and depend on that instead.`
              : "Check whether it still fits, and remove the dependency.",
          },
        ];
      },
    );
  },

  // Warn when the links of a chain lead nowhere, or when they are missing
  (input) => {
    const known = new Set([
      ...input.pages.map((p) => p.slug),
      ...(input.iterations ?? []).flatMap((it) =>
        Object.values(it.pagesByPhase).flatMap((list) =>
          list.map((p) => p.slug),
        ),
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
      const { title, status, problems, noWork } =
        rec.data as unknown as Decision;
      if (status === "replaced") return [];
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
  },

  // 4. Warn when a plan has work left but no page shows it
  (input) => {
    const planTemplateIds = new Set(
      input.templates
        .filter((t) => t.blocks.includes("executable-plan-spec"))
        .map((t) => t.id),
    );
    if (input.pages.some((p) => planTemplateIds.has(p.pageType))) return [];

    return (input.records?.plan ?? []).flatMap((rec): ValidationIssue[] => {
      const plan = rec.data as unknown as ExecutablePlan;
      const open = plan.steps.filter((s) => s.status !== "done").length;
      if (open === 0) return [];
      const artifactId = `record:plan:${rec.id}`;
      return [
        {
          severity: "warning",
          category: "reference",
          code: "plan-without-page",
          artifactId,
          location: artifactId,
          message: `Plan "${plan.title}" has ${open} unfinished step(s), but no page shows it in the browser.`,
          suggestion:
            "Create one with `atelier page upsert --phase plan --type executable-plan`.",
        },
      ];
    });
  },

  // 5. Steps with an unknown role, or that can never start
  (input) =>
    (input.records?.plan ?? []).flatMap((rec) =>
      planStepIssues(
        rec.data as unknown as ExecutablePlan,
        `record:plan:${rec.id}`,
        input.roles,
      ),
    ),

  // 6. Warn when two reviews of the same step can run at the same time
  (input) =>
    (input.records?.plan ?? []).flatMap((rec): ValidationIssue[] => {
      const artifactId = recordArtifactId("plan", rec.id);
      return overlappingReviews(rec.data as unknown as ExecutablePlan).map(
        ({ first, second, step }) => ({
          severity: "warning",
          category: "plan",
          code: "plan-reviews-overlap",
          artifactId,
          location: `${artifactId}:${second.id}`,
          message: `The reviews "${first.title}" and "${second.title}" can run at the same time, and both look at "${step.title}". The findings of the second one would then wait for a click.`,
          suggestion: `Let "${second.title}" depend on "${first.title}": add \`${first.id}\` to the \`dependsOn\` of \`${second.id}\`.`,
        }),
      );
    }),

  // 7. Warn when a plan reuses a measure of an archived plan, because the old result counts for it
  (input) => {
    const archived = new Set(
      (input.iterations ?? []).flatMap((it) => artifactsOf(it).measures ?? []),
    );
    return (input.records?.plan ?? []).flatMap((rec): ValidationIssue[] => {
      const plan = rec.data as unknown as ExecutablePlan;
      if (plan.steps.every((s) => s.status === "done")) return [];
      const artifactId = recordArtifactId("plan", rec.id);
      return (plan.measures ?? [])
        .filter((m) => archived.has(m.id))
        .map((m) => ({
          severity: "warning",
          category: "plan",
          code: "plan-measure-id-reused",
          artifactId,
          location: `${artifactId}:${m.id}`,
          message: `The measure "${m.name}" has the id "${m.id}", which a plan in an iteration already uses. A result that was recorded for the old plan would count for this one.`,
          suggestion: "Give the measure a new id.",
        }));
    });
  },
];

function planStepIssues(
  plan: ExecutablePlan,
  artifactId: string,
  catalog: RoleCatalog | undefined,
): readonly ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const report = (
    severity: ValidationIssue["severity"],
    code: string,
    stepId: string,
    message: string,
    suggestion?: string,
  ) =>
    issues.push({
      severity,
      category: "plan",
      code,
      artifactId,
      location: `${artifactId}:${stepId}`,
      message,
      ...(suggestion ? { suggestion } : {}),
    });
  const known = new Set(
    [...plan.steps, ...(plan.archivedSteps ?? [])].map((s) => s.id),
  );

  for (const { id, title, role, dependsOn, status } of plan.steps) {
    // A finished step can have a role that does not exist any more.
    if (
      catalog &&
      role &&
      status !== "done" &&
      !catalog.roles.some((r) => r.id === role)
    ) {
      report(
        "error",
        "plan-step-unknown-role",
        id,
        `Step "${title}" has the unknown role "${role}".`,
        `Use one of ${catalog.roles.map((r) => r.id).join(", ")}.`,
      );
    }
    for (const dep of dependsOn ?? []) {
      if (!known.has(dep)) {
        report(
          "error",
          "plan-step-missing-dependency",
          id,
          `Step "${title}" depends on "${dep}", which does not exist.`,
        );
      }
    }
  }
  const cycles = detectDirectedCycles(
    plan.steps.map((s) => s.id),
    (id) => plan.steps.find((s) => s.id === id)?.dependsOn ?? [],
  );
  for (const cycle of cycles) {
    report(
      "error",
      "plan-step-cycle",
      cycle[0] ?? "",
      `These steps depend on each other, so none can start: ${cycle.join(" → ")}.`,
    );
  }
  return issues;
}
