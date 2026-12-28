import {
  type AlignmentPolicy,
  type ArchivePolicy,
  type ArtifactEdge,
  type PageState,
  pageArtifactId,
  recordArtifactId,
  selectRelevantCollectionRecords,
} from "../../model/index.ts";
import { modelsOf, namedSourcesOf } from "./chains.ts";
import { grillingIdOf } from "./grilling-state.ts";
import type {
  BuildReport,
  Decision,
  ExecutablePlan,
  PlanStep,
} from "./schemas.ts";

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

    // Sources -> Discover roots. A source that a page names marks only the pages that name it.
    const namedSources = namedSourcesOf(pages);
    for (const src of records.sources ?? []) {
      if (namedSources.has(src.id)) continue;
      const from = recordArtifactId("sources", src.id);
      for (const p of discoverRoots) {
        edges.push({
          from,
          to: pageArtifactId(p.slug),
          kind: "phase-flow",
          reason: "The page builds on this source",
        });
      }
    }

    // Decisions -> decision-log pages, and one-way doors -> Model & Plan
    const hasPlan = (records.plan ?? []).length > 0;
    const planArtId = recordArtifactId("plan", "default");
    const hasReport = (records.report ?? []).length > 0;
    const reportArtId = recordArtifactId("report", "default");

    for (const rec of records.decisions ?? []) {
      const d = rec.data as unknown as Decision;
      const from = recordArtifactId("decisions", rec.id);
      for (const dst of discussRoots) {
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
          ? d.problems.flatMap((problem) => modelsOf(problem, pages))
          : modelRoots;
        for (const dst of models) {
          edges.push({
            from,
            to: pageArtifactId(dst.slug),
            kind: "phase-flow",
            reason: "The model has to follow this one-way door",
          });
        }
        for (const dst of planRoots) {
          edges.push({
            from,
            to: pageArtifactId(dst.slug),
            kind: "phase-flow",
            reason: "The plan has to follow this one-way door",
          });
        }
        if (hasPlan) {
          edges.push({
            from,
            to: planArtId,
            kind: "phase-flow",
            reason: "The plan has to follow this one-way door",
          });
        }
      }
    }

    // Model roots & Plan roots -> singleton plan -> singleton report
    if (hasPlan) {
      for (const m of modelRoots) {
        edges.push({
          from: pageArtifactId(m.slug),
          to: planArtId,
          kind: "phase-flow",
          reason: "The steps follow the model",
        });
      }
      for (const p of planRoots) {
        edges.push({
          from: pageArtifactId(p.slug),
          to: planArtId,
          kind: "phase-flow",
          reason: "The steps have to match the page of the plan",
        });
      }
    }
    if (hasReport) {
      if (hasPlan) {
        edges.push({
          from: planArtId,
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

    return edges;
  },
  evaluateAlignment: ({ pages, drift, records, recordedMeasuresCount }) => {
    const driftByPage = new Map<string, boolean>();
    for (const node of drift.nodes) {
      if (node.kind === "page" && node.id.startsWith("page:")) {
        driftByPage.set(node.id.slice(5), node.drifted);
      }
    }

    const plan =
      (records.plan?.[0]?.data as unknown as ExecutablePlan | undefined) ??
      null;
    const report =
      (records.report?.[0]?.data as unknown as BuildReport | undefined) ?? null;
    const hasPlan = Boolean(plan && (plan.steps.length > 0 || report));
    const allStepsDone =
      Boolean(plan) &&
      ((plan?.steps.length ?? 0) > 0
        ? (plan?.steps ?? []).every((s) => s.status === "done")
        : report?.status === "passed");
    const definedMeasuresCount = plan?.measures?.length ?? 0;
    const allMeasuresRecorded =
      definedMeasuresCount === 0 ||
      recordedMeasuresCount >= definedMeasuresCount;
    const cycleSettled = allStepsDone && allMeasuresRecorded;

    const result: Record<string, PageState> = {};
    for (const page of pages) {
      const isDrifted = driftByPage.get(page.slug) ?? false;
      if (isDrifted || !page.body.trim() || !hasPlan) {
        result[page.slug] = "open";
      } else if (cycleSettled) {
        result[page.slug] = "settled";
      } else {
        result[page.slug] = "aligned";
      }
    }
    return result;
  },
};

export const HYPERAGENTIC_ARCHIVE_POLICY: ArchivePolicy = {
  stageConnectors: {
    discuss: "leads to decisions",
    model: "leads to a model",
    plan: "leads to a plan",
  },
  snapshotCollections: ["decisions", "diagrams"],
  onCloseIteration: async ({
    pagesToArchive,
    remainingPages,
    records,
    upsertRecord,
    deleteRecord,
  }) => {
    for (const { slug } of pagesToArchive) {
      const id = grillingIdOf(slug);
      if (records.grillings?.some((r) => r.id === id)) {
        await deleteRecord("grillings", id);
      }
    }
    const relevantDecisions = selectRelevantCollectionRecords(
      records.decisions ?? [],
      pagesToArchive,
    ).map((r) => r.id);

    const planRec = records.plan?.[0];
    const plan = planRec?.data as unknown as ExecutablePlan | undefined;
    const report = records.report?.[0]?.data as unknown as
      | BuildReport
      | undefined;

    // The steps belong to the page of the plan, so they stay in the plan as long as it stays.
    const planStays = remainingPages.some(
      (p) => p.pageType === "executable-plan",
    );
    const done = planStays
      ? []
      : (plan?.steps ?? []).filter((s) => s.status === "done");
    const archived = planStays ? [] : (plan?.archivedSteps ?? []);
    const isNew = (s: PlanStep) => !s.inIteration;
    const executedStepTitles = [...archived.filter(isNew), ...done].map(
      (s) => s.title,
    );

    // The steps can still be read, and the next iteration does not list them again.
    if (plan && executedStepTitles.length > 0) {
      await upsertRecord("plan", "default", {
        ...plan,
        steps: plan.steps.filter((s) => !done.includes(s)),
        archivedSteps: [...archived, ...done].map((s) => ({
          ...s,
          inIteration: true,
        })),
        updatedAt: new Date().toISOString(),
      });
    }

    return {
      collections: {
        decisions: relevantDecisions,
      },
      artifacts: {
        executedStepTitles,
        ...(report
          ? {
              reportStatus: report.status,
              reportSummary: report.summary,
            }
          : {}),
      },
    };
  },
};
