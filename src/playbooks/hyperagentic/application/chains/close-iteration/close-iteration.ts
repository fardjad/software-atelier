import {
  type IterationCloseContext,
  type IterationCloseResult,
  type Page,
  placeholdersIn,
  selectRelevantCollectionRecords,
} from "../../../../../model/index.ts";
import {
  type ArchivedChain,
  archivedPlanWork,
  chainIdOf,
  chainPages,
  chainsOf,
  type IterationArtifacts,
  openQuestionsPlacedOn,
  type ProblemChain,
  stepFinder,
} from "../../../model/chains/index.ts";
import type { Question } from "../../../model/decisions/index.ts";
import { grillingIdOf } from "../../../model/grilling/index.ts";
import { measuresOf } from "../../../model/impact/index.ts";
import {
  type BuildReport,
  type ExecutablePlan,
  neededSteps,
  type PlanStep,
} from "../../../model/plans/index.ts";
import type { CloseIterationContext } from "./ports/context.ts";

/** What an iteration keeps of the chains that go into it, and what leaves the plan with them. */

type Data = Readonly<Record<string, unknown>>;

const archivedChainOf = (chain: ProblemChain): ArchivedChain => ({
  problem: chain.problem.slug,
  pages: chainPages(chain).map((p) => p.slug),
  decisions: chain.decisions.map(({ id, title, verdict, noWork }) => ({
    id,
    title,
    verdict,
    ...(noWork ? { noWork } : {}),
  })),
  steps: chain.steps
    .filter((s) => s.status === "done")
    .map(({ id, title }) => ({ id, title })),
});

/** The diagrams and questions that these pages show, as they are now. */
function shownRecords(
  pages: readonly Page[],
  records: IterationCloseContext["records"],
): { readonly diagrams: readonly Data[]; readonly questions: readonly Data[] } {
  const shown = pages.flatMap((p) => placeholdersIn(p.body));
  const pick = (collection: string, ids: ReadonlySet<string>) =>
    (records[collection] ?? [])
      .filter((r) => ids.has(r.id))
      .map((r) => ({ ...r.data, id: r.id }));
  const idsOf = (kind: string) =>
    shown.filter((h) => h.kind === kind).map((h) => h.id);
  const questions = pick("questions", new Set(idsOf("question")));
  const inOptions = questions.flatMap((q) =>
    ((q as unknown as Question).options ?? []).flatMap(
      (o) => o.diagramId ?? [],
    ),
  );
  return {
    diagrams: pick("diagrams", new Set([...idsOf("diagram"), ...inOptions])),
    questions,
  };
}

/**
 * Whether what somebody wrote about a plan is about these steps. It is about an earlier plan if it
 * is older than all of them. A step without a time was done after the last iteration at the earliest.
 */
function isAboutSteps(
  writtenAt: string,
  steps: readonly PlanStep[],
  iterations: IterationCloseContext["iterations"],
): boolean {
  const closed = iterations.map((i) => i.closedAt).sort();
  const lastClosed = closed.at(-1) ?? "";
  return steps.some((s) => (s.completedAt ?? lastClosed) <= writtenAt);
}

export async function closeIteration(
  ctx: CloseIterationContext,
): Promise<IterationCloseResult> {
  const { pagesToArchive, copies, remainingPages, records, iterations } = ctx;
  const leaving = new Set(pagesToArchive.map((p) => p.slug));
  const planRecord = records.plan?.[0];
  const plan = planRecord?.data as unknown as ExecutablePlan | undefined;
  const open = (plan?.steps ?? []).find(
    (s) => s.status !== "done" && s.carriesOut?.some((p) => leaving.has(p)),
  );
  if (open) {
    const page = open.carriesOut?.find((p) => leaving.has(p));
    throw new Error(
      `The step "${open.title}" is not done, and it carries out the page "${page}", so this page cannot go into an iteration. Nothing was changed.`,
    );
  }

  const archivedIds = new Set(ctx.groups.map((g) => g.id));
  const chains = chainsOf({
    pages: [...remainingPages, ...pagesToArchive],
    records,
    iterations,
    templates: ctx.playbook.templates,
    // A chain that has a drifted page is not finished, so it is not here.
    drift: { nodes: [] },
  }).filter((c) => archivedIds.has(c.problem.slug));
  const inChains = new Set(
    chains.flatMap((c) => chainPages(c).map((p) => p.slug)),
  );

  const planLeaves = pagesToArchive.some(
    (p) => p.pageType === "executable-plan",
  );
  const finished = [
    ...(plan?.archivedSteps ?? []),
    ...(plan?.steps ?? []).filter((s) => s.status === "done"),
  ];
  const needed = neededSteps(
    plan ?? {},
    remainingPages,
    archivedPlanWork(iterations),
  );
  const stepsFor = stepFinder({ records, iterations });
  const touched = new Set(stepsFor(...leaving).map((s) => s.id));
  const moved = new Set(
    finished
      .filter((s) => !s.inIteration && !needed.has(s.id))
      .filter((s) => planLeaves || touched.has(s.id))
      .map((s) => s.id),
  );

  const pageSteps = Object.fromEntries(
    pagesToArchive
      .filter((p) => !inChains.has(p.slug))
      .map(({ slug }) => [slug, stepsFor(slug).map((s) => s.id)])
      .filter(([, ids]) => ids?.length),
  ) as Record<string, readonly string[]>;

  const decisions = new Set([
    ...selectRelevantCollectionRecords(records.decisions ?? [], [
      ...pagesToArchive,
      ...copies,
    ]).map((r) => r.id),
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
  const archived = new Set([...pagesToArchive, ...copies].map((p) => p.slug));
  const measures = measuresOf(records).filter((m) => archived.has(m.page));

  if (plan && planRecord && (moved.size > 0 || planLeaves)) {
    const archive = (step: PlanStep): PlanStep => ({
      ...step,
      ...(moved.has(step.id) ? { inIteration: true as const } : {}),
      ...(planLeaves ? { planInIteration: true as const } : {}),
    });
    const leavesPlan = (s: PlanStep) =>
      s.status === "done" && (planLeaves || moved.has(s.id));
    await ctx.upsertRecord("plan", planRecord.id, {
      ...plan,
      steps: plan.steps.filter((s) => !leavesPlan(s)),
      archivedSteps: [
        ...(plan.archivedSteps ?? []),
        ...plan.steps.filter(leavesPlan),
      ].map(archive),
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
    if (leaving.has(page)) await deleteIfThere("measures", id);
  }
  for (const { problem } of chains) {
    await deleteIfThere("chains", chainIdOf(problem.slug));
  }

  const artifacts = {
    executedStepTitles: finished
      .filter((s) => moved.has(s.id))
      .map((s) => s.title),
    ...(chains.length > 0 ? { chains: chains.map(archivedChainOf) } : {}),
    ...(Object.keys(pageSteps).length > 0 ? { pageSteps } : {}),
    ...(diagrams.length > 0 ? { diagrams } : {}),
    ...(questions.length > 0 ? { questions } : {}),
    ...(openQuestions.length > 0 ? { openQuestions } : {}),
    ...(measures.length > 0 ? { measures } : {}),
    ...(report
      ? { reportStatus: report.status, reportSummary: report.summary }
      : {}),
  } satisfies IterationArtifacts & Data;
  return { collections: { decisions: [...decisions] }, artifacts };
}
