import {
  type ActorRef,
  type Iteration,
  listIterationPages,
} from "../../../../model/index.ts";
import type { Decision } from "../decisions/index.ts";
import type { Grilling } from "../grilling/index.ts";
import type { Measure } from "../impact/index.ts";
import type {
  ArchivedPlanWork,
  ExecutablePlan,
  PlanStep,
} from "../plans/index.ts";
import type { NoNewSteps, WhatPagesSaid } from "./schemas.ts";

/** What an iteration keeps of chains and pages, and what it says about the steps of a plan. */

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
  readonly noNewSteps?: NoNewSteps;
}

/** The plan that carried out what is in an iteration. Steps that were not done are only here. */
export type EarlierPlan = Pick<
  ExecutablePlan,
  "title" | "intent" | "constraints" | "invariants" | "checks" | "steps"
>;

/** A chain or a page that came back from an iteration. It links the pages to their earlier plan. */
export interface CameBack {
  /** The slug of the problem, or of a page that is in no chain. */
  readonly page: string;
  readonly at: string;
  /** What the pages said then. */
  readonly said: WhatPagesSaid;
  /** The ids of the steps of the earlier plan that were for these pages. */
  readonly steps: readonly string[];
  /** Results before this show how it was before the work. Empty if all of them count. */
  readonly measuredSince: string;
}

/** What the embedded Playbook saves in `artifacts` of an iteration. Older ones have less. */
export interface IterationArtifacts {
  readonly chains?: readonly ArchivedChain[];
  readonly plan?: EarlierPlan;
  /** What came back from here and is not archived again. */
  readonly cameBack?: readonly CameBack[];
  /** What links the pages here to the plans of iterations before this one. */
  readonly earlier?: readonly (CameBack & { readonly iteration: string })[];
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
