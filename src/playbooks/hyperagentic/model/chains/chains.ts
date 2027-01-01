import {
  type ActorRef,
  type InitiativeDriftReport,
  type Iteration,
  isUnwritten,
  listIterationPages,
  type Page,
  pageArtifactId,
} from "../../../../model/index.ts";
import type { Decision, Question } from "../decisions/index.ts";
import type { Grilling } from "../grilling/index.ts";
import {
  isImpactPage,
  type Measure,
  type MeasuredGoal,
  measuredGoal,
  measuresOf,
} from "../impact/index.ts";
import {
  type ArchivedPlanWork,
  carriesOut,
  type ExecutablePlan,
  type PlanStep,
  stepsOf,
} from "../plans/index.ts";
import {
  type QuestionState,
  questionsByPages,
  questionsListedOn,
} from "./chain-questions.ts";
import type { Chain } from "./schemas.ts";

/** What belongs to the chain of a problem: its pages, the steps of the plan, and its measures. */

type LinkedPage = Pick<Page, "slug" | "phase" | "pageType" | "dependsOn">;

const isProblem = (page: LinkedPage): boolean =>
  page.pageType === "problem-brief";

/** Whether a page names another one as something that it builds on. */
const names = (page: LinkedPage, slug: string): boolean =>
  (page.dependsOn ?? []).some((dep) => dep === slug || dep === `page:${slug}`);

/** The pages in Discuss that name the problem. The decision log is about all problems. */
export const discussionsOf = <P extends LinkedPage>(
  problem: string,
  pages: readonly P[],
): readonly P[] =>
  pages.filter(
    (p) =>
      p.phase === "discuss" &&
      p.pageType !== "decision-log" &&
      names(p, problem),
  );

/**
 * The pages in Model that name a discussion of the problem. If such a page names problems itself,
 * it is only about those, because several problems can share a discussion.
 */
export function modelsOf<P extends LinkedPage>(
  problem: string,
  pages: readonly P[],
): readonly P[] {
  const discussions = discussionsOf(problem, pages);
  const problems = pages.filter(isProblem);
  return pages.filter((p) => {
    if (p.phase !== "model") return false;
    if (!discussions.some((d) => names(p, d.slug))) return false;
    const about = problems.filter((other) => names(p, other.slug));
    return about.length === 0 || about.some((other) => other.slug === problem);
  });
}

/** The impact pages that name the problem. */
export const impactPagesOf = <P extends LinkedPage>(
  problem: string,
  pages: readonly P[],
): readonly P[] => pages.filter((p) => isImpactPage(p) && names(p, problem));

/** The ids of the sources that at least one page names in `dependsOn`. */
export const namedSourcesOf = (
  pages: readonly LinkedPage[],
): ReadonlySet<string> =>
  new Set(
    pages.flatMap((p) =>
      (p.dependsOn ?? []).map((dep) =>
        dep.replace(/^(record:sources|sources?):/, ""),
      ),
    ),
  );

// --- What an iteration keeps of the chains ---

export interface ArchivedChain {
  /** The slug of the problem. */
  readonly problem: string;
  /** The slugs of all pages of the chain. */
  readonly pages: readonly string[];
  readonly decisions: readonly (Pick<
    Decision,
    "id" | "title" | "verdict" | "noWork"
  > & { readonly status?: "proposed" })[];
  /** Only finished ones. */
  readonly steps: readonly Pick<PlanStep, "id" | "title">[];
  /** What the record of the chain said. */
  readonly needsModel?: boolean;
  readonly needsImpact?: boolean;
  readonly needsImpactBy?: ActorRef;
}

/** The plan that carried out what is in an iteration. Steps that were not done are only here. */
export type EarlierPlan = Pick<
  ExecutablePlan,
  "title" | "intent" | "constraints" | "invariants" | "checks" | "steps"
>;

/** What the embedded Playbook saves in `artifacts` of an iteration. Older ones have less. */
export interface IterationArtifacts {
  readonly chains?: readonly ArchivedChain[];
  readonly plan?: EarlierPlan;
  /** The grillings of the pages that left. */
  readonly grillings?: readonly Grilling[];
  /** For each page without a chain, the ids of the finished steps that carried it out. */
  readonly pageSteps?: Readonly<Record<string, readonly string[]>>;
  /** The diagrams and questions that a copy of a page shows, as they were. */
  readonly diagrams?: readonly Readonly<Record<string, unknown>>[];
  readonly questions?: readonly Readonly<Record<string, unknown>>[];
  /** The ids of the questions that a page here asked, and that were open when it was archived. */
  readonly openQuestions?: readonly string[];
  /** The measures of the impact pages that are here, with all results. */
  readonly measures?: readonly Measure[];
  /** What somebody wrote about the results before there were impact pages. */
  readonly assessment?: { readonly summary: string };
}

export const artifactsOf = ({ artifacts }: Iteration): IterationArtifacts =>
  (artifacts ?? {}) as IterationArtifacts;

// --- The state of each chain ---

export const CHAIN_PARTS = [
  "problem",
  "discuss",
  "model",
  "plan",
  "impact",
] as const;
export type ChainPart = (typeof CHAIN_PARTS)[number];

/** What is missing in a chain. They are in the order in which somebody closes them. */
export const CHAIN_GAPS = {
  "not-described": "problem",
  "no-discussion": "discuss",
  drifted: null,
  "open-question": null,
  "to-accept": "discuss",
  "no-decision": "discuss",
  "model-unknown": "model",
  "no-model": "model",
  // Somebody says what should get better before the work starts, so these come before the steps.
  "impact-unknown": "impact",
  "no-impact": "impact",
  "no-step": "plan",
  "step-not-done": "plan",
  "not-measured": "impact",
  "goal-not-met": "impact",
} as const satisfies Record<string, ChainPart | null>;

export type ChainGapKind = keyof typeof CHAIN_GAPS;

export interface ChainGap {
  readonly kind: ChainGapKind;
  /** The part of the chain in which it is. */
  readonly part: ChainPart;
  /** The slug or id of what it is about, such as a question. Missing if it does not exist yet. */
  readonly about?: string;
}

/** `not-needed` is a part that the chain does without, such as a model that nobody needs. */
export type ChainPartState = "done" | "unfinished" | "missing" | "not-needed";

export interface ProblemChain {
  readonly problem: Page;
  readonly discussions: readonly Page[];
  readonly models: readonly Page[];
  readonly impacts: readonly Page[];
  /** The steps that carry out a page of the chain, and their reviews, also archived ones. */
  readonly steps: readonly PlanStep[];
  /** Proposed and accepted ones. */
  readonly decisions: readonly Decision[];
  readonly questions: readonly Question[];
  /** Missing as long as nobody said it. */
  readonly needsModel?: boolean;
  readonly needsImpact?: boolean;
  /** Who said that it needs an impact page or none. Missing if a page says it. */
  readonly needsImpactBy?: ActorRef;
  /** What its impact pages want to reach, and if they did. */
  readonly goals: readonly MeasuredGoal[];
  /** Whether an accepted decision ends the chain without work. */
  readonly noWork: boolean;
  readonly parts: Readonly<Record<ChainPart, ChainPartState>>;
  /** Everything that is missing, in the order in which somebody closes it. */
  readonly gaps: readonly ChainGap[];
  /** What is missing first. Null if the chain is finished. */
  readonly gap: ChainGap | null;
}

export interface ChainState extends QuestionState {
  readonly drift: Pick<InitiativeDriftReport, "nodes">;
  readonly iterations: readonly Iteration[];
}

/** The element id of a step on the page of the plan. */
export const stepAnchor = (id: string): string => `plan-step-${id}`;

export const chainPages = ({
  problem,
  discussions,
  models,
  impacts,
}: Pick<
  ProblemChain,
  "problem" | "discussions" | "models" | "impacts"
>): readonly Page[] => [problem, ...discussions, ...models, ...impacts];

/** The steps of the plan that no iteration has. An archived one is done, whatever its status says. */
const currentSteps = ({
  records,
}: Pick<ChainState, "records">): readonly PlanStep[] => {
  const plan = records.plan?.[0]?.data as unknown as ExecutablePlan | undefined;
  const archived = (plan?.archivedSteps ?? []).map((s) => ({
    ...s,
    status: "done" as const,
  }));
  return [...archived, ...(plan?.steps ?? [])].filter((s) => !s.inIteration);
};

/** Whether an iteration has the page, and this step carried it out until then. */
const wasFor = (iteration: Iteration, page: string, step: string): boolean => {
  const { chains = [], pageSteps = {} } = artifactsOf(iteration);
  if (pageSteps[page]?.includes(step)) return true;
  // A copy stayed in its phase, so the step is still for the same page.
  const isCopy = listIterationPages(iteration).some(
    (p) => p.slug === page && p.copy,
  );
  return (
    !isCopy &&
    chains.some(
      (c) => c.pages.includes(page) && c.steps.some((s) => s.id === step),
    )
  );
};

export function archivedPlanWork(
  iterations: readonly Iteration[],
): ArchivedPlanWork {
  return {
    hasStep: (id) =>
      iterations.some((it) => {
        const { chains, pageSteps, plan } = artifactsOf(it);
        return (
          plan?.steps.some((s) => s.id === id) ||
          chains?.some((c) => c.steps.some((s) => s.id === id)) ||
          Object.values(pageSteps ?? {}).some((ids) => ids.includes(id))
        );
      }),
    carriedOut: (page, step) => iterations.some((it) => wasFor(it, page, step)),
  };
}

/** Finds the steps that carry out one of some pages, and their reviews. */
export const stepFinder = (
  state: Pick<ChainState, "records" | "iterations">,
): ((...pages: readonly string[]) => readonly PlanStep[]) => {
  const archive = archivedPlanWork(state.iterations);
  const steps = currentSteps(state);
  return (...pages) =>
    stepsOf(steps, (step) =>
      pages.some((page) => carriesOut(step, page, archive)),
    );
};

/** Works out the chain of each problem, in the order of the pages. */
export function chainsOf(state: ChainState): readonly ProblemChain[] {
  const { pages, records, drift, iterations, templates } = state;
  const steps = currentSteps(state);
  const kept = iterations.map(artifactsOf);
  const archive = archivedPlanWork(iterations);
  const drifted = new Set(
    drift.nodes.filter((n) => n.drifted).map((n) => n.id),
  );
  const isWritten = (page: Page) => !isUnwritten(page, templates);
  const belongTo = questionsByPages(state);

  const drafts = pages.filter(isProblem).map((problem) => {
    const { slug } = problem;
    const discussions = discussionsOf(slug, pages);
    const models = modelsOf(slug, pages);
    const impacts = impactPagesOf(slug, pages);
    const old = kept.flatMap((a) =>
      (a.chains ?? []).filter((c) => c.problem === slug),
    );
    const oldDecisions = new Set(
      old.flatMap((c) => c.decisions.map((d) => d.id)),
    );
    const oldSteps = new Set(old.flatMap((c) => c.steps.map((s) => s.id)));
    const decisions = (records.decisions ?? [])
      .map((r) => r.data as unknown as Decision)
      .filter(
        (d) =>
          d.status !== "replaced" &&
          d.problems?.includes(slug) &&
          !oldDecisions.has(d.id),
      );
    const { needsModel, needsImpact, needsImpactBy } = ((
      records.chains ?? []
    ).find((r) => r.data.problem === slug)?.data ?? {}) as Partial<Chain>;
    const noWork = decisions.some((d) => d.status === "accepted" && d.noWork);
    /** The steps that carry out one of these pages. */
    const stepsFor = (slugs: ReadonlySet<string>) =>
      stepsOf(
        steps,
        (step) =>
          !oldSteps.has(step.id) &&
          [...slugs].some((page) => carriesOut(step, page, archive)),
      );
    return {
      problem,
      discussions,
      models,
      impacts,
      decisions,
      noWork,
      stepsFor,
      steps: stepsFor(
        new Set(
          chainPages({ problem, discussions, models, impacts }).map(
            (p) => p.slug,
          ),
        ),
      ),
      ...(needsModel === undefined ? {} : { needsModel }),
      ...(impacts.length > 0
        ? { needsImpact: true }
        : {
            ...(needsImpact === undefined ? {} : { needsImpact }),
            ...(needsImpactBy ? { needsImpactBy } : {}),
          }),
    };
  });

  const measures = measuresOf(records);
  const lastClosed = iterations
    .map((it) => it.closedAt ?? "")
    .sort()
    .at(-1);
  /** When the work for the problems of a page was done. Older results show how it was before. */
  const doneAt = (page: string): string =>
    drafts
      .filter((d) => d.impacts.some((p) => p.slug === page))
      .flatMap((d) => d.steps.filter((s) => s.status === "done"))
      .map((s) => s.completedAt ?? lastClosed ?? "")
      .sort()
      .at(-1) ?? "";

  return drafts.map(({ stepsFor, ...chain }) => {
    const { problem, discussions, models, impacts, decisions, noWork } = chain;
    const { needsModel, needsImpact, steps: chainSteps } = chain;
    const own = chainPages(chain);
    const slugs = new Set(own.map((p) => p.slug));
    const questions = belongTo(own);
    const goals = impacts.flatMap(({ slug }) =>
      measures
        .filter((m) => m.page === slug)
        .map((m) => measuredGoal(m, doneAt(slug))),
    );
    // A step for a page that is shared with work is work for that other chain.
    const withWork = new Set(
      drafts
        .filter((d) => !d.noWork && d.problem !== problem)
        .flatMap((d) => chainPages(d).map((p) => p.slug)),
    );
    const openStep = (
      noWork
        ? stepsFor(new Set([...slugs].filter((slug) => !withWork.has(slug))))
        : chainSteps
    ).find((s) => s.status !== "done");

    const partOf = (slug: string): ChainPart =>
      slug === problem.slug
        ? "problem"
        : models.some((m) => m.slug === slug)
          ? "model"
          : impacts.some((i) => i.slug === slug)
            ? "impact"
            : "discuss";
    const gaps: ChainGap[] = [];
    const add = (kind: ChainGapKind, about?: string, part?: ChainPart) =>
      gaps.push({
        kind,
        part: part ?? CHAIN_GAPS[kind] ?? "problem",
        ...(about ? { about } : {}),
      });

    if (!isWritten(problem)) add("not-described", problem.slug);
    if (!discussions.some(isWritten)) {
      add("no-discussion", discussions[0]?.slug);
    }
    for (const { slug } of own) {
      if (drifted.has(pageArtifactId(slug))) add("drifted", slug, partOf(slug));
    }
    for (const { id } of questions) {
      const page = own.find((p) => belongTo([p]).some((q) => q.id === id));
      add("open-question", id, partOf(page?.slug ?? problem.slug));
    }
    const proposed = decisions.filter((d) => d.status === "proposed");
    for (const { id } of proposed) add("to-accept", id);
    if (!decisions.some((d) => d.status === "accepted")) add("no-decision");
    if (!noWork) {
      if (needsModel === undefined) add("model-unknown");
      if (needsModel && !models.some(isWritten)) {
        add("no-model", models[0]?.slug);
      }
      if (needsImpact === undefined) add("impact-unknown");
      const isReady = ({ slug }: Page) =>
        goals.some(({ measure }) => measure.page === slug);
      if (needsImpact && !impacts.some((p) => isWritten(p) && isReady(p))) {
        add("no-impact", impacts[0]?.slug);
      }
      if (chainSteps.length === 0) add("no-step");
    }
    if (openStep) add("step-not-done", openStep.id);
    if (!noWork) {
      for (const { measure, state } of goals) {
        if (state === "waits" || state === "not-measured") {
          add("not-measured", measure.id);
        }
      }
      for (const { measure, state } of goals) {
        if (state === "not-met") add("goal-not-met", measure.id);
      }
    }

    const has = (part: ChainPart, ...kinds: readonly ChainGapKind[]) =>
      gaps.some(
        (g) =>
          g.part === part && (kinds.length === 0 || kinds.includes(g.kind)),
      );
    const stateOf = (part: ChainPart, isThere: boolean): ChainPartState => {
      const missing = ["not-described", "no-discussion", "no-model"] as const;
      if (has(part, ...missing, "no-impact", "no-step")) return "missing";
      if (has(part)) return "unfinished";
      return isThere ? "done" : "not-needed";
    };
    return {
      ...chain,
      goals,
      questions,
      parts: {
        problem: stateOf("problem", true),
        discuss: stateOf("discuss", true),
        model: stateOf("model", models.length > 0),
        plan: stateOf("plan", chainSteps.length > 0),
        impact: stateOf("impact", impacts.length > 0),
      },
      gaps,
      gap: gaps[0] ?? null,
    };
  });
}

/** The open questions that a page lists: those of its chains, or its own if it has none. */
export const openQuestionsOn = (
  page: Page,
  state: ChainState,
): readonly Question[] =>
  questionsListedOn(
    page,
    chainsOf(state)
      .map(chainPages)
      .filter((own) => own.some((p) => p.slug === page.slug)),
    state,
  );
