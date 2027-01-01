import {
  type ArchiveContext,
  type ArchiveResult,
  selectRelevantCollectionRecords,
} from "../../../../../model/index.ts";
import {
  type ArchivedChain,
  archivedPlanWork,
  artifactsOf,
  type CameBack,
  type Chain,
  chainIdOf,
  chainPages,
  chainsOf,
  type EarlierPlan,
  type IterationArtifacts,
  openQuestionsPlacedOn,
  type ProblemChain,
  planPageIn,
  stepFinder,
} from "../../../model/chains/index.ts";
import {
  type Grilling,
  grillingIdOf,
  grillingOf,
} from "../../../model/grilling/index.ts";
import { MEASURES, measuresOf } from "../../../model/impact/index.ts";
import {
  type BuildReport,
  type ExecutablePlan,
  neededSteps,
  openStepsLeaving,
  type PlanStep,
  withoutPages,
} from "../../../model/plans/index.ts";
import { archiveApproval } from "../archive-approval.ts";
import { shownRecords } from "../shown-records.ts";
import { checkNobodyWorks, checkOrder } from "../work-in-progress.ts";
import type { ArchiveChainsContext } from "./ports/context.ts";

/** What an iteration keeps of the chains that are archived, and what leaves the plan with them. */

type Data = Readonly<Record<string, unknown>>;

const archivedChainOf = (
  chain: ProblemChain,
  records: ArchiveContext["records"],
): ArchivedChain => ({
  problem: chain.problem.slug,
  pages: chainPages(chain).map((p) => p.slug),
  ...saidAbout(chain.problem.slug, records),
  decisions: chain.decisions.map(({ id, title, verdict, noWork, status }) => ({
    id,
    title,
    verdict,
    ...(noWork ? { noWork } : {}),
    ...(status === "proposed" ? { status } : {}),
  })),
  steps: chain.steps
    .filter((s) => s.status === "done")
    .map(({ id, title }) => ({ id, title })),
});

/** What the record of a chain says. An impact page answers one of its questions too. */
function saidAbout(
  problem: string,
  records: ArchiveContext["records"],
): Pick<
  ArchivedChain,
  "needsModel" | "needsImpact" | "needsImpactBy" | "noNewSteps"
> {
  const { needsModel, needsImpact, needsImpactBy, noNewSteps } =
    (records.chains?.find((r) => r.data.problem === problem)?.data ??
      {}) as Partial<Chain>;
  return {
    ...(needsModel === undefined ? {} : { needsModel }),
    ...(needsImpact === undefined ? {} : { needsImpact }),
    ...(needsImpactBy ? { needsImpactBy } : {}),
    ...(noNewSteps ? { noNewSteps } : {}),
  };
}

/** When the last of the chains that are not ready came back. */
const lastComeBack = ({
  unready,
  records,
}: Pick<ArchiveContext, "unready" | "records">): string =>
  (records.chains ?? [])
    .map(({ data }) => data as Partial<Chain>)
    .filter((c) => unready.some((u) => u.page === c.problem))
    .reduce(
      (last, { cameBackAt = "" }) => (cameBackAt > last ? cameBackAt : last),
      "",
    );

/**
 * Whether what somebody wrote about a plan is about these steps. It is about an earlier plan if it
 * is older than all of them. A step without a time was done after the last iteration at the earliest.
 */
function isAboutSteps(
  writtenAt: string,
  steps: readonly PlanStep[],
  iterations: ArchiveContext["iterations"],
): boolean {
  const closed = iterations.map((i) => i.closedAt).sort();
  const lastClosed = closed.at(-1) ?? "";
  return steps.some((s) => (s.completedAt ?? lastClosed) <= writtenAt);
}

export async function archiveChains(
  ctx: ArchiveChainsContext,
): Promise<ArchiveResult> {
  const { pagesToArchive, copies, remainingPages, records, iterations } = ctx;
  const leaving = new Set(pagesToArchive.map((p) => p.slug));
  const planRecord = records.plan?.[0];
  const plan = planRecord?.data as unknown as ExecutablePlan | undefined;
  const archivedIds = new Set(ctx.groups.map((g) => g.id));
  const chains = chainsOf({
    pages: [...remainingPages, ...pagesToArchive],
    records,
    iterations,
    templates: ctx.playbook.templates,
    drift: ctx.drift,
  }).filter((c) => archivedIds.has(c.problem.slug));
  const inChains = new Set(
    chains.flatMap((c) => chainPages(c).map((p) => p.slug)),
  );
  const archivedPages = [...pagesToArchive, ...copies];
  const slugs = new Set(archivedPages.map((p) => p.slug));
  const measures = measuresOf(records).filter((m) => slugs.has(m.page));

  const planPage = planPageIn({
    pages: [...remainingPages, ...pagesToArchive],
    iterations,
  });
  const planLeaves = planPage !== undefined && leaving.has(planPage.slug);
  const finished = [
    ...(plan?.archivedSteps ?? []).map(asDone),
    ...(plan?.steps ?? []).filter((s) => s.status === "done"),
  ];
  const archive = archivedPlanWork(iterations);
  const needed = neededSteps(plan ?? {}, remainingPages, archive);
  const stepsFor = stepFinder({ records, iterations });
  const touched = new Set(stepsFor(...leaving).map((s) => s.id));
  const moved = new Set(
    finished
      .filter((s) => !s.inIteration && !needed.has(s.id))
      .filter((s) => planLeaves || touched.has(s.id))
      .map((s) => s.id),
  );
  const openSteps = openStepsLeaving(
    plan ?? {},
    {
      leaving: [...leaving],
      remaining: remainingPages.map((p) => p.slug),
      planLeaves,
    },
    archive,
  );
  const chainSteps = chains.flatMap((c) => c.steps);

  checkNobodyWorks(ctx, {
    ...{ measures, pages: archivedPages },
    steps: [...chainSteps, ...openSteps],
    decisions: chains.flatMap((c) => c.decisions),
  });
  checkOrder(
    plan?.steps ?? [],
    openSteps,
    "would leave the plan. Change the plan first, or archive both.",
  );
  const approval =
    ctx.unready.length > 0
      ? archiveApproval(ctx, "archive something that is not ready", {
          since: lastComeBack(ctx),
        })
      : undefined;

  const pageSteps = Object.fromEntries(
    pagesToArchive
      .filter((p) => !inChains.has(p.slug))
      .map(({ slug }): [string, readonly string[]] => [
        slug,
        stepsFor(slug)
          .filter((s) => s.status === "done")
          .map((s) => s.id),
      ])
      .filter(([, ids]) => ids.length > 0),
  );

  const decisions = new Set([
    ...selectRelevantCollectionRecords(
      records.decisions ?? [],
      archivedPages,
    ).map((r) => r.id),
    ...chains.flatMap((c) => c.decisions.map((d) => d.id)),
  ]);
  const { diagrams, questions } = shownRecords(copies, records);
  const openQuestions = openQuestionsPlacedOn(pagesToArchive, { records });
  const leavingSteps = finished.filter(
    (s) => moved.has(s.id) || (planLeaves && !s.planInIteration),
  );
  const ifAboutThese = <T extends { readonly updatedAt: string }>(
    written: T | undefined,
  ) =>
    written && isAboutSteps(written.updatedAt, leavingSteps, iterations)
      ? written
      : undefined;
  const report = ifAboutThese(
    records.report?.[0]?.data as unknown as BuildReport | undefined,
  );
  const grillings = pagesToArchive
    .map((p) => grillingOf(records, p.slug))
    .filter((g): g is Grilling => g !== undefined);
  const workedOn = new Set(
    [...chainSteps, ...stepsFor(...leaving), ...leavingSteps, ...openSteps].map(
      (s) => s.id,
    ),
  );
  // These pages have their links to earlier plans with them, because others can get their slugs.
  const goes = ({ page }: CameBack) => leaving.has(page);
  const cameBackBefore = iterations.filter((it) =>
    artifactsOf(it).cameBack?.some(goes),
  );
  const earlier = cameBackBefore.flatMap((it) =>
    (artifactsOf(it).cameBack ?? [])
      .filter(goes)
      .map((c) => ({ ...c, iteration: it.id })),
  );
  const earlierPlan = plan && earlierPlanOf(plan, workedOn);

  if (
    plan &&
    planRecord &&
    (moved.size > 0 || planLeaves || openSteps.length > 0)
  ) {
    const archiveStep = (step: PlanStep): PlanStep => ({
      ...step,
      ...(moved.has(step.id) ? { inIteration: true as const } : {}),
      ...(planLeaves ? { planInIteration: true as const } : {}),
    });
    const leavesPlan = (s: PlanStep) =>
      s.status === "done" && (planLeaves || moved.has(s.id));
    await ctx.upsertRecord("plan", planRecord.id, {
      ...plan,
      steps: plan.steps
        .filter((s) => !leavesPlan(s) && !openSteps.includes(s))
        .map((s) =>
          s.status === "done"
            ? s
            : withoutPages(s, (page) => leaving.has(page)),
        ),
      archivedSteps: [
        ...(plan.archivedSteps ?? []),
        ...plan.steps.filter(leavesPlan),
      ].map(archiveStep),
      updatedAt: new Date().toISOString(),
    });
  }
  const deleteIfThere = async (collection: string, id: string) => {
    if (records[collection]?.some((r) => r.id === id)) {
      await ctx.deleteRecord(collection, id);
    }
  };
  for (const slug of leaving) {
    await deleteIfThere("grillings", grillingIdOf(slug));
  }
  for (const { id, page } of measures) {
    if (leaving.has(page)) await deleteIfThere(MEASURES, id);
  }
  for (const { problem } of chains) {
    await deleteIfThere("chains", chainIdOf(problem.slug));
  }

  const artifacts = {
    executedStepTitles: finished
      .filter((s) => moved.has(s.id))
      .map((s) => s.title),
    ...(chains.length > 0
      ? { chains: chains.map((c) => archivedChainOf(c, records)) }
      : {}),
    ...(earlierPlan ? { plan: earlierPlan } : {}),
    ...(earlier.length > 0 ? { earlier } : {}),
    ...(Object.keys(pageSteps).length > 0 ? { pageSteps } : {}),
    ...(diagrams.length > 0 ? { diagrams } : {}),
    ...(questions.length > 0 ? { questions } : {}),
    ...(openQuestions.length > 0 ? { openQuestions } : {}),
    ...(measures.length > 0 ? { measures } : {}),
    ...(grillings.length > 0 ? { grillings } : {}),
    ...(report
      ? { reportStatus: report.status, reportSummary: report.summary }
      : {}),
  } satisfies IterationArtifacts & Data;
  return {
    collections: { decisions: [...decisions] },
    artifacts,
    iterations: Object.fromEntries(
      cameBackBefore.map((it) => [
        it.id,
        {
          ...it.artifacts,
          cameBack: artifactsOf(it).cameBack?.filter((c) => !goes(c)),
        },
      ]),
    ),
    ...(approval ? { basis: approval } : {}),
  };
}

/** Atelier counts each archived step as done, whatever its status says. */
const asDone = (step: PlanStep): PlanStep => ({ ...step, status: "done" });

/** The plan with these steps only. Undefined if it did nothing for what is archived. */
function earlierPlanOf(
  plan: ExecutablePlan,
  ids: ReadonlySet<string>,
): EarlierPlan | undefined {
  const { title, intent, constraints, invariants, checks } = plan;
  const steps = [...(plan.archivedSteps ?? []).map(asDone), ...plan.steps]
    .filter((s) => ids.has(s.id))
    .map(({ inIteration: _moved, planInIteration: _plan, ...step }) => step);
  return steps.length > 0
    ? { title, intent, constraints, invariants, checks, steps }
    : undefined;
}
