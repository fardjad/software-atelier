import {
  type ArchiveContext,
  type ArchiveResult,
  type Page,
  placeholdersIn,
  selectRelevantCollectionRecords,
} from "../../../../../model/index.ts";
import {
  type ArchivedChain,
  archivedPlanWork,
  type Chain,
  chainIdOf,
  chainPages,
  chainsOf,
  type EarlierPlan,
  type IterationArtifacts,
  openQuestionsPlacedOn,
  type ProblemChain,
  stepFinder,
} from "../../../model/chains/index.ts";
import {
  type Approval,
  decisionOfTask,
  type Question,
  resolveApproval,
} from "../../../model/decisions/index.ts";
import {
  type Grilling,
  grillingIdOf,
  grillingOf,
} from "../../../model/grilling/index.ts";
import {
  MEASURE_ORIGIN,
  MEASURES,
  type Measure,
  measuresOf,
} from "../../../model/impact/index.ts";
import {
  type BuildReport,
  type ExecutablePlan,
  neededSteps,
  openStepsLeaving,
  PLAN_STEP_ORIGIN,
  type PlanStep,
} from "../../../model/plans/index.ts";
import type { ArchiveChainsContext } from "./ports/context.ts";

/** What an iteration keeps of the chains that are archived, and what leaves the plan with them. */

type Data = Readonly<Record<string, unknown>>;

const NOTHING = "Nothing was changed.";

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
): Pick<ArchivedChain, "needsModel" | "needsImpact" | "needsImpactBy"> {
  const { needsModel, needsImpact, needsImpactBy } = (records.chains?.find(
    (r) => r.data.problem === problem,
  )?.data ?? {}) as Partial<Chain>;
  return {
    ...(needsModel === undefined ? {} : { needsModel }),
    ...(needsImpact === undefined ? {} : { needsImpact }),
    ...(needsImpactBy ? { needsImpactBy } : {}),
  };
}

/** The diagrams and questions that these pages show, as they are now. */
function shownRecords(
  pages: readonly Page[],
  records: ArchiveContext["records"],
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
  iterations: ArchiveContext["iterations"],
): boolean {
  const closed = iterations.map((i) => i.closedAt).sort();
  const lastClosed = closed.at(-1) ?? "";
  return steps.some((s) => (s.completedAt ?? lastClosed) <= writtenAt);
}

/** Names whatever an agent works on in these chains, or is about to. */
function checkNobodyWorks(
  ctx: Pick<ArchiveChainsContext, "openTasks" | "records">,
  archived: {
    readonly pages: readonly Page[];
    readonly steps: readonly PlanStep[];
    readonly measures: readonly Measure[];
    readonly chains: readonly ProblemChain[];
  },
): void {
  const decisions = archived.chains.flatMap((c) => c.decisions);
  for (const task of ctx.openTasks) {
    const { kind, id } = task.origin ?? {};
    const step =
      kind === PLAN_STEP_ORIGIN && archived.steps.find((s) => s.id === id);
    const measure =
      kind === MEASURE_ORIGIN && archived.measures.find((m) => m.id === id);
    const decision = decisions.find((d) => d.id === decisionOfTask(task));
    const what =
      (step && `step "${step.title}"`) ||
      (measure && `measure "${measure.name}"`) ||
      (decision && `decision "${decision.title}"`);
    if (what) {
      throw new Error(
        `An agent works on the ${what}, or is about to. Wait until the task ${task.id} is done, or withdraw it. ${NOTHING}`,
      );
    }
  }
  const grilled = archived.pages.find(
    (p) => grillingOf(ctx.records, p.slug)?.status === "running",
  );
  if (grilled) {
    throw new Error(
      `The page "${grilled.slug}" is being grilled. Stop the grilling, or wait until it ends. ${NOTHING}`,
    );
  }
}

/** A step that stays would wait for one that nobody does any more. */
function checkOrder(
  steps: readonly PlanStep[],
  leaving: readonly PlanStep[],
): void {
  for (const step of steps) {
    if (step.status === "done" || leaving.includes(step)) continue;
    const before = leaving.find((s) => step.dependsOn?.includes(s.id));
    if (before) {
      throw new Error(
        `The step "${step.title}" stays in the plan, and it depends on the step "${before.title}", which is not done and would leave the plan. Change the plan first, or archive both. ${NOTHING}`,
      );
    }
  }
}

/** Where the user decided to archive what is not ready. In the browser, they do it themselves. */
function approvalOf(ctx: ArchiveChainsContext): Approval | undefined {
  if (ctx.unready.length === 0) return undefined;
  if (ctx.basis === undefined && ctx.origin !== "browser") {
    throw new Error(
      `Only the user decides to archive something that is not ready. Say where they did with \`--basis\`: {"kind":"comment","id":"..."}, {"kind":"question","id":"..."}, {"kind":"message"} for what they last typed to you in your console, or {"kind":"quote","quote":"..."}. ${NOTHING}`,
    );
  }
  return resolveApproval(ctx.basis ?? { kind: "button" }, ctx);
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

  const planLeaves = pagesToArchive.some(
    (p) => p.pageType === "executable-plan",
  );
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
    ...{ chains, measures, pages: archivedPages },
    steps: [...chainSteps, ...openSteps],
  });
  checkOrder(plan?.steps ?? [], openSteps);
  const approval = approvalOf(ctx);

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
    [...chainSteps, ...stepsFor(...leaving), ...leavingSteps]
      .filter((s) => s.status === "done")
      .concat(openSteps)
      .map((s) => s.id),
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
        .map((s) => (s.status === "done" ? s : withoutPages(s, leaving))),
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
    ...(approval ? { basis: approval } : {}),
  };
}

/** Atelier counts each archived step as done, whatever its status says. */
const asDone = (step: PlanStep): PlanStep => ({ ...step, status: "done" });

/** A step that stays no longer carries out pages that left. Another page can get their slugs. */
const withoutPages = (step: PlanStep, gone: ReadonlySet<string>): PlanStep =>
  step.carriesOut?.some((page) => gone.has(page))
    ? { ...step, carriesOut: step.carriesOut.filter((page) => !gone.has(page)) }
    : step;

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
