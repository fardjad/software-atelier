import {
  buildArtifactDependencyGraph,
  detectDirectedCycles,
  isRecordedLink,
  type PlaybookValidator,
  recordArtifactId,
  type ValidationIssue,
} from "../../../../model/index.ts";
import { isOver } from "./removal.ts";
import type { Decision } from "./schemas.ts";

export const validateDecisionDependencies: PlaybookValidator = (input) => {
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
};

export const validateDecisionPageLinks: PlaybookValidator = (input) => {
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
};

export const validateReplacedDecisionLinks: PlaybookValidator = (input) => {
  const decisions = input.records?.decisions ?? [];
  const dataOf = (id: string) =>
    decisions.find((r) => recordArtifactId("decisions", r.id) === id)
      ?.data as unknown as Decision | undefined;
  return buildArtifactDependencyGraph(input).edges.flatMap(
    ({ from, to, kind }): ValidationIssue[] => {
      const old = dataOf(from);
      const isPage = to.startsWith("page:");
      if (kind !== "explicit" || !old || !isOver(old)) return [];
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
};
