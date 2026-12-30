import type {
  AlignmentPolicy,
  ArchivePolicy,
  ArtifactEdge,
} from "../../../../model/index.ts";
import {
  addSourceEdges,
  artifactsOf,
  evaluatePageStates,
  groupByProblem,
  modelsOf,
  pagesWithoutWork,
} from "../chains/index.ts";
import { addDecisionEdges } from "../decisions/index.ts";
import { addPlanEdges, PLAN } from "../plans/index.ts";

export const HYPERAGENTIC_ALIGNMENT_POLICY: AlignmentPolicy = {
  phaseFlow: [
    {
      from: "discover",
      to: "discuss",
      reason: "Decisions build on the problem",
    },
    {
      from: "discuss",
      to: "model",
      reason: "The model follows the decisions",
    },
    {
      from: "model",
      to: "plan",
      reason: "The plan follows the model",
    },
  ],
  templateDependencies: [
    {
      fromPageType: "solution-measures",
      dependsOnPageType: "problem-brief",
      reason: "The solution builds on the problem brief",
    },
  ],
  computeExtraEdges: ({ pages, records }) => {
    const edges: ArtifactEdge[] = [];
    const pageBySlug = new Map(pages.map((p) => [p.slug, p]));
    const isRoot = (p: (typeof pages)[number]) =>
      !p.parentSlug || !pageBySlug.has(p.parentSlug);

    const discoverRoots = pages.filter(
      (p) => p.phase === "discover" && isRoot(p),
    );
    const discussRoots = pages.filter(
      (p) => p.phase === "discuss" && isRoot(p),
    );
    const modelRoots = pages.filter((p) => p.phase === "model" && isRoot(p));
    const planRoots = pages.filter((p) => p.phase === "plan" && isRoot(p));

    const hasPlan = (records.plan?.length ?? 0) > 0;
    addSourceEdges(edges, pages, records.sources, discoverRoots);
    addDecisionEdges(
      edges,
      records.decisions,
      {
        discuss: discussRoots,
        model: modelRoots,
        plan: planRoots,
      },
      (problem) => modelsOf(problem, pages),
      hasPlan ? PLAN : undefined,
    );
    addPlanEdges(
      edges,
      modelRoots,
      planRoots,
      hasPlan,
      (records.report?.length ?? 0) > 0,
    );
    return edges;
  },
  evaluateAlignment: evaluatePageStates,
  groupPages: groupByProblem,
  listAddablePages: pagesWithoutWork,
};

export const HYPERAGENTIC_ARCHIVE_POLICY: ArchivePolicy = {
  stageConnectors: {
    discuss: "leads to decisions",
    model: "leads to a model",
    plan: "leads to a plan",
  },
  snapshotCollections: ["decisions", "diagrams"],
  searchEntries: (iteration) => {
    const summary = artifactsOf(iteration).assessment?.summary;
    return summary
      ? [{ id: "impact", title: "Atelier Impact", body: summary }]
      : undefined;
  },
};
