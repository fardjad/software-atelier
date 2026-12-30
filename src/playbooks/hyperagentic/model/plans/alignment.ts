import {
  type ArtifactEdge,
  type Page,
  pageArtifactId,
  recordArtifactId,
} from "../../../../model/index.ts";
import { PLAN } from "./plan-id.ts";

/** Model and Plan pages link to the plan record; reports follow the steps and the plan pages. */
export function addPlanEdges(
  edges: ArtifactEdge[],
  modelRoots: readonly Page[],
  planRoots: readonly Page[],
  hasPlan: boolean,
  hasReport: boolean,
) {
  if (hasPlan) {
    for (const m of modelRoots) {
      edges.push({
        from: pageArtifactId(m.slug),
        to: PLAN,
        kind: "phase-flow",
        reason: "The steps follow the model",
      });
    }
    for (const p of planRoots) {
      edges.push({
        from: pageArtifactId(p.slug),
        to: PLAN,
        kind: "phase-flow",
        reason: "The steps have to match the page of the plan",
      });
    }
  }
  if (hasReport) {
    const reportArtId = recordArtifactId("report", "default");
    if (hasPlan) {
      edges.push({
        from: PLAN,
        to: reportArtId,
        kind: "phase-flow",
        reason: "The build report is about these steps",
      });
    }
    for (const p of planRoots) {
      edges.push({
        from: pageArtifactId(p.slug),
        to: reportArtId,
        kind: "phase-flow",
        reason: "The build report is about this plan",
      });
    }
  }
}
