import {
  type ArtifactEdge,
  type ArtifactId,
  type CollectionRecordsMap,
  type Page,
  pageArtifactId,
  recordArtifactId,
} from "../../../../model/index.ts";
import type { Decision } from "./schemas.ts";

/** Decision logs contain decisions; Model and Plan follow one-way doors. */
export function addDecisionEdges(
  edges: ArtifactEdge[],
  decisions: CollectionRecordsMap[string] | undefined,
  roots: {
    discuss: readonly Page[];
    model: readonly Page[];
    plan: readonly Page[];
  },
  modelPagesOf: (problem: string) => readonly Page[],
  planId: ArtifactId | undefined,
) {
  for (const rec of decisions ?? []) {
    const d = rec.data as unknown as Decision;
    const from = recordArtifactId("decisions", rec.id);
    for (const dst of roots.discuss) {
      if (dst.pageType === "decision-log") {
        edges.push({
          from,
          to: pageArtifactId(dst.slug),
          kind: "phase-flow",
          reason: "The decision log contains this decision",
        });
      }
    }
    if (d.reversalCost === "one-way") {
      const models = d.problems?.length
        ? d.problems.flatMap((problem) => modelPagesOf(problem))
        : roots.model;
      for (const dst of models) {
        edges.push({
          from,
          to: pageArtifactId(dst.slug),
          kind: "phase-flow",
          reason: "The model has to follow this one-way door",
        });
      }
      for (const dst of roots.plan) {
        edges.push({
          from,
          to: pageArtifactId(dst.slug),
          kind: "phase-flow",
          reason: "The plan has to follow this one-way door",
        });
      }
      if (planId) {
        edges.push({
          from,
          to: planId,
          kind: "phase-flow",
          reason: "The plan has to follow this one-way door",
        });
      }
    }
  }
}
