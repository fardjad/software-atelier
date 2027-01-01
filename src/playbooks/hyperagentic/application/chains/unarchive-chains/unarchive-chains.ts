import {
  type Iteration,
  listIterationPages,
  type ReturningGroup,
  selectRelevantCollectionRecords,
  type UnarchiveResult,
} from "../../../../../model/index.ts";
import {
  artifactsOf,
  type CameBack,
  chainIdOf,
  earlierPlanIn,
  type IterationArtifacts,
  openQuestionsPlacedOn,
  saidNow,
} from "../../../model/chains/index.ts";
import { grillingIdOf } from "../../../model/grilling/index.ts";
import {
  MEASURES,
  type Measure,
  measuresOf,
  withResultsOf,
} from "../../../model/impact/index.ts";
import { type PlanStep, stepsOf } from "../../../model/plans/index.ts";
import { archiveApproval } from "../archive-approval.ts";
import { shownRecords } from "../shown-records.ts";
import type { UnarchiveChainsContext } from "./ports/context.ts";

/** Restores what left with chains, and keeps in each iteration what it still needs. */

export async function unarchiveChains(
  ctx: UnarchiveChainsContext,
): Promise<UnarchiveResult> {
  const { iterations, remaining, returning, groups } = ctx;
  if (ctx.reasons.length > 0) {
    archiveApproval(ctx, "take back that something was archived with a reason");
  }
  const byId = new Map(iterations.map((it) => [it.id, it]));
  const partsOf = (id: string): IterationArtifacts => {
    const iteration = byId.get(id);
    return iteration ? artifactsOf(iteration) : {};
  };
  const now = new Date().toISOString();

  for (const measure of measuresToSave(ctx, partsOf)) {
    await ctx.restoreRecord(MEASURES, measure.id, { ...measure });
  }
  for (const { page, iteration } of returning) {
    const { grillings = [] } = partsOf(iteration);
    const grilling = grillings.find((g) => g.page === page.slug);
    if (grilling) {
      const id = grillingIdOf(page.slug);
      await ctx.restoreRecord("grillings", id, { ...grilling });
    }
  }
  for (const { id: problem, iteration } of groups) {
    const { chains = [] } = partsOf(iteration);
    const chain = chains.find((c) => c.problem === problem);
    if (!chain) continue;
    const { needsModel, needsImpact, needsImpactBy, noNewSteps } = chain;
    const id = chainIdOf(problem);
    await ctx.restoreRecord("chains", id, {
      ...{ id, problem, updatedAt: now },
      ...(needsModel === undefined ? {} : { needsModel }),
      ...(needsImpact === undefined ? {} : { needsImpact }),
      ...(needsImpactBy ? { needsImpactBy } : {}),
      ...(noNewSteps ? { noNewSteps } : {}),
    });
  }

  const links = planLinks(ctx, now);
  const isNeeded = (id: string) =>
    [...links].some(
      ([of, { cameBack, earlier }]) =>
        (of === id && cameBack.length > 0) ||
        earlier.some((e) => e.iteration === id),
    );
  return Object.fromEntries(
    iterations.flatMap((before) => {
      const { id } = before;
      const after = remaining.find((it) => it.id === id);
      const { cameBack = [], earlier = [] } = links.get(id) ?? {};
      if (
        !after &&
        cameBack.length === (artifactsOf(before).cameBack ?? []).length
      ) {
        return [];
      }
      const { artifacts, ...kept } = after
        ? keptIn(before, after, ctx)
        : { artifacts: before.artifacts ?? {} };
      const { cameBack: _, earlier: _old, ...rest } = artifacts;
      return [
        [
          id,
          {
            ...kept,
            isNeeded: isNeeded(id),
            artifacts: {
              ...rest,
              ...(cameBack.length > 0 ? { cameBack } : {}),
              ...(earlier.length > 0 ? { earlier } : {}),
            },
          },
        ],
      ];
    }),
  );
}

/**
 * The measures of the pages that come back. A page that stayed gets the results that only the copy
 * in an iteration has, because that copy goes away.
 */
function measuresToSave(
  { returning, groups, iterations, records }: UnarchiveChainsContext,
  partsOf: (id: string) => IterationArtifacts,
): readonly Measure[] {
  const current = new Map(measuresOf(records).map((m) => [m.id, m]));
  const changed = new Map<string, Measure>();
  const measuresIn = (iteration: string, page: string) =>
    (partsOf(iteration).measures ?? []).filter((m) => m.page === page);
  for (const { page, iteration } of returning) {
    for (const measure of measuresIn(iteration, page.slug)) {
      const other = current.get(measure.id) ?? changed.get(measure.id);
      if (other) {
        throw new Error(
          `The measure "${measure.name}" of the page "${page.slug}" cannot come back, because "${other.name}" on the page "${other.page}" has the same id, "${measure.id}". Delete that one first. Nothing was changed.`,
        );
      }
      changed.set(measure.id, measure);
    }
  }
  const cameFrom = new Map(returning.map((r) => [r.page.slug, r.iteration]));
  for (const group of groups) {
    const pages = iterations
      .filter((it) => it.id === group.iteration)
      .flatMap(listIterationPages)
      .filter((p) => p.copy && group.pages.includes(p.slug))
      .filter((p) => cameFrom.get(p.slug) !== group.iteration);
    for (const { slug } of pages) {
      for (const copy of measuresIn(group.iteration, slug)) {
        const measure = changed.get(copy.id) ?? current.get(copy.id);
        if (measure?.page !== slug) continue;
        const next = withResultsOf(measure, copy);
        if (next !== measure) changed.set(copy.id, next);
      }
    }
  }
  return [...changed.values()];
}

interface PlanLinks {
  readonly cameBack: readonly CameBack[];
  readonly earlier: NonNullable<IterationArtifacts["earlier"]>;
}

/** What links the pages to their earlier plans, for each iteration. */
function planLinks(
  { iterations, groups, pages }: UnarchiveChainsContext,
  now: string,
): ReadonlyMap<string, PlanLinks> {
  const links = new Map(
    iterations.map((it): [string, PlanLinks] => {
      const { cameBack = [], earlier = [] } = artifactsOf(it);
      return [it.id, { cameBack, earlier }];
    }),
  );
  const change = (id: string, update: (old: PlanLinks) => PlanLinks) => {
    const old = links.get(id);
    if (old) links.set(id, update(old));
  };
  for (const group of groups) {
    const from = iterations.find((it) => it.id === group.iteration);
    if (!from) continue;
    const moved = artifactsOf(from).earlier?.filter((e) => e.page === group.id);
    change(from.id, (old) => ({
      ...old,
      earlier: old.earlier.filter((e) => e.page !== group.id),
    }));
    for (const { iteration, ...link } of moved ?? []) {
      change(iteration, (old) => ({
        ...old,
        cameBack: [...old.cameBack, link],
      }));
    }
    const steps = stepsFor(group, from);
    const isPlanPage = pages.some(
      (p) => p.slug === group.id && p.pageType === "executable-plan",
    );
    // The page of a plan that came back twice is still about its first iteration.
    if (steps.length === 0 && (!isPlanPage || moved?.length)) continue;
    const link: CameBack = {
      ...{ page: group.id, at: now },
      said: saidNow(pages.filter((p) => group.pages.includes(p.slug))),
      steps: steps.map((s) => s.id),
      measuredSince: measuredSince(group.id, from, steps),
    };
    change(from.id, (old) => ({ ...old, cameBack: [...old.cameBack, link] }));
  }
  return links;
}

/** The steps of the plan in the iteration that were for a chain or a page. */
function stepsFor(
  { id, pages }: ReturningGroup,
  iteration: Iteration,
): readonly PlanStep[] {
  const { chains = [], pageSteps = {} } = artifactsOf(iteration);
  const listed = new Set([
    ...(chains.find((c) => c.problem === id)?.steps.map((s) => s.id) ?? []),
    ...(pageSteps[id] ?? []),
  ]);
  const all = earlierPlanIn(iteration)?.steps ?? [];
  const own = new Set(
    stepsOf(all, (s) => pages.some((slug) => s.carriesOut?.includes(slug))),
  );
  return all.filter((s) => listed.has(s.id) || own.has(s));
}

/**
 * A chain that was ready had results that count, whatever their time says. In another one, a
 * result from before the work still shows how it was before.
 */
function measuredSince(
  page: string,
  { reasons = [] }: Iteration,
  steps: readonly PlanStep[],
): string {
  if (!reasons.some((r) => r.page === page)) return "";
  return (
    steps
      .map((s) => s.completedAt ?? "")
      .sort()
      .at(-1) ?? ""
  );
}

/** What an iteration still has to keep of its chains, for the pages that are left. */
function keptIn(
  before: Iteration,
  after: Iteration,
  { groups, pages, records }: UnarchiveChainsContext,
) {
  const old = artifactsOf(before);
  const left = listIterationPages(after);
  const ids = new Set(
    groups.filter((g) => g.iteration === before.id).map((g) => g.id),
  );
  const chains = old.chains?.filter((c) => !ids.has(c.problem)) ?? [];
  const isLeft = (slug: string) => left.some((p) => p.slug === slug);
  const hasLeft = (slug: string) =>
    left.some((p) => p.slug === slug && !p.copy);
  const grillings = old.grillings?.filter((g) => hasLeft(g.page)) ?? [];
  const measures = old.measures?.filter((m) => isLeft(m.page)) ?? [];
  const pageSteps = Object.entries(old.pageSteps ?? {}).filter(([slug]) =>
    hasLeft(slug),
  );
  const shownIn = (slugs: readonly { readonly slug: string }[]) => {
    const all = pages.filter((p) => slugs.some((s) => s.slug === p.slug));
    return new Set(
      openQuestionsPlacedOn(all, {
        records: { ...records, grillings: grillingRecords(old) },
      }),
    );
  };
  const back = shownIn(
    listIterationPages(before).filter((p) => !p.copy && !hasLeft(p.slug)),
  );
  const openQuestions = old.openQuestions?.filter((id) => !back.has(id)) ?? [];

  const copies = left.filter((p) => p.copy);
  const now = shownRecords(copies, records);
  /** As an earlier copy showed them, or else as they are now. */
  const asShown = (kind: "diagrams" | "questions") =>
    now[kind].map((r) => old[kind]?.find((o) => o.id === r.id) ?? r);
  const diagrams = asShown("diagrams");
  const questions = asShown("questions");
  const plan = earlierPlanIn(before);

  const {
    chains: _chains,
    grillings: _grillings,
    measures: _measures,
    pageSteps: _pageSteps,
    openQuestions: _open,
    diagrams: _diagrams,
    questions: _questions,
    plan: _plan,
    ...rest
  } = old;
  const decisions = new Set([
    ...chains.flatMap((c) => c.decisions.map((d) => d.id)),
    ...selectRelevantCollectionRecords(records.decisions ?? [], left).map(
      (r) => r.id,
    ),
  ]);
  return {
    collections: { ...after.collections, decisions: [...decisions] },
    artifacts: {
      ...rest,
      ...(chains.length > 0 ? { chains } : {}),
      ...(plan ? { plan } : {}),
      ...(pageSteps.length > 0
        ? { pageSteps: Object.fromEntries(pageSteps) }
        : {}),
      ...(diagrams.length > 0 ? { diagrams } : {}),
      ...(questions.length > 0 ? { questions } : {}),
      ...(openQuestions.length > 0 ? { openQuestions } : {}),
      ...(measures.length > 0 ? { measures } : {}),
      ...(grillings.length > 0 ? { grillings } : {}),
    },
  };
}

const grillingRecords = ({ grillings = [] }: IterationArtifacts) =>
  grillings.map((data) => ({
    ...{ id: grillingIdOf(data.page), collection: "grillings" },
    ...{ data: { ...data }, updatedAt: data.startedAt },
  }));
