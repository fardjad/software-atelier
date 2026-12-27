import {
  type AlignmentPolicy,
  type ArchivePolicy,
  type ArtifactEdge,
  type IterationState,
  pageArtifactId,
  recordArtifactId,
  selectRelevantCollectionRecords,
} from "../../model/index.ts";
import { grillingIdOf } from "./grilling-state.ts";
import type { BuildReport, Decision, ExecutablePlan } from "./schemas.ts";

export const HYPERAGENTIC_ALIGNMENT_POLICY: AlignmentPolicy = {
  phaseFlow: [
    {
      from: "discover",
      to: "discuss",
      reason: "Discover problem framing feeds Discuss tradeoffs",
    },
    {
      from: "discuss",
      to: "model",
      reason: "Discuss decisions & bets shape Model & Design",
    },
    {
      from: "model",
      to: "plan",
      reason: "Model & Architecture boundaries compile into Plan",
    },
  ],
  templateDependencies: [
    {
      fromDocType: "hypotheses-measures",
      dependsOnDocType: "problem-brief",
      reason: "Solution direction & measures build on Problem Brief",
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

    // Sources -> Discover roots
    for (const src of records.sources ?? []) {
      const from = recordArtifactId("sources", src.id);
      for (const p of discoverRoots) {
        edges.push({
          from,
          to: pageArtifactId(p.slug),
          kind: "phase-flow",
          reason: "Discovery source informs discovery document",
        });
      }
    }

    // Decisions -> decision-log pages, and hard decisions -> Model & Plan
    const hasPlan = (records.plan ?? []).length > 0;
    const planArtId = recordArtifactId("plan", "default");
    const hasReport = (records.report ?? []).length > 0;
    const reportArtId = recordArtifactId("report", "default");

    for (const rec of records.decisions ?? []) {
      const d = rec.data as unknown as Decision;
      const from = recordArtifactId("decisions", rec.id);
      for (const dst of discussRoots) {
        if (dst.docType === "decision-log") {
          edges.push({
            from,
            to: pageArtifactId(dst.slug),
            kind: "phase-flow",
            reason: "Living decision reflected in Decision Log",
          });
        }
      }
      if (d.reversalCost === "hard") {
        for (const dst of modelRoots) {
          edges.push({
            from,
            to: pageArtifactId(dst.slug),
            kind: "phase-flow",
            reason: `One-way decision ${rec.id} constrains Model & Design`,
          });
        }
        for (const dst of planRoots) {
          edges.push({
            from,
            to: pageArtifactId(dst.slug),
            kind: "phase-flow",
            reason: `One-way decision ${rec.id} constrains Executable Plan`,
          });
        }
        if (hasPlan) {
          edges.push({
            from,
            to: planArtId,
            kind: "phase-flow",
            reason: `One-way decision ${rec.id} constrains Executable Plan`,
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
          reason: "Model & Design compiles into structured Plan",
        });
      }
      for (const p of planRoots) {
        edges.push({
          from: pageArtifactId(p.slug),
          to: planArtId,
          kind: "phase-flow",
          reason: "Executable Plan page syncs with structured Plan",
        });
      }
    }
    if (hasReport) {
      if (hasPlan) {
        edges.push({
          from: planArtId,
          to: reportArtId,
          kind: "phase-flow",
          reason: "Build report evaluates Executable Plan",
        });
      }
      for (const p of planRoots) {
        edges.push({
          from: pageArtifactId(p.slug),
          to: reportArtId,
          kind: "phase-flow",
          reason: "Build report evaluates Plan page",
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

    const result: Record<string, IterationState> = {};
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
    discuss: "shaped into solutions & bets",
    model: "modeled & designed into architecture",
    plan: "compiled into executable work & verified",
  },
  snapshotCollections: ["decisions", "diagrams"],
  onCloseIteration: async ({
    pagesToArchive,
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

    const executedStepTitles = (plan?.steps ?? [])
      .filter((s) => s.status === "done")
      .map((s) => s.title);

    // Clear done steps from active plan on close
    if (plan?.steps.some((s) => s.status === "done")) {
      const remainingSteps = plan.steps.filter((s) => s.status !== "done");
      await upsertRecord("plan", "default", {
        ...(plan as unknown as Record<string, unknown>),
        steps: remainingSteps,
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
