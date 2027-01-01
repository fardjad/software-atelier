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
  iterationOfPlanPage,
  modelsOf,
  pagesWithoutWork,
} from "../chains/index.ts";
import { addDecisionEdges } from "../decisions/index.ts";
import { addMeasureEdges, measureSearchText } from "../impact/index.ts";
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
    {
      from: "discover",
      to: "impact",
      reason: "What should get better follows from the problem",
    },
  ],
  templateDependencies: [
    {
      fromPageType: "solution-direction",
      dependsOnPageType: "problem-brief",
      reason: "The solution builds on the problem brief",
    },
  ],
  computeExtraEdges: ({ pages, records, iterations }) => {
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
    // The page of a plan that came back is not about the plan of now.
    const planRoots = pages.filter(
      (p) =>
        p.phase === "plan" && isRoot(p) && !iterationOfPlanPage(p, iterations),
    );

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
    addMeasureEdges(edges, records);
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
    impact: "leads to an impact",
  },
  snapshotCollections: ["decisions", "diagrams"],
  groups: (iteration) =>
    (artifactsOf(iteration).chains ?? []).map(({ problem, pages }) => ({
      id: problem,
      pages,
    })),
  searchEntries: (iteration) => {
    const { assessment, measures = [] } = artifactsOf(iteration);
    return [
      ...(assessment?.summary
        ? [{ id: "impact", title: "Impact", body: assessment.summary }]
        : []),
      ...measures.map((m) => ({
        id: `measure-${m.id}`,
        title: m.name,
        body: measureSearchText(m),
      })),
    ];
  },
};
