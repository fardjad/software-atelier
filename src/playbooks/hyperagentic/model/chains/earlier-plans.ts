import {
  type CollectionRecordsMap,
  type Iteration,
  type Page,
  pageFingerprint,
} from "../../../../model/index.ts";
import type { ExecutablePlan, PlanStep } from "../plans/index.ts";
import {
  artifactsOf,
  type CameBack,
  type EarlierPlan,
} from "./iteration-artifacts.ts";
import type { WhatPagesSaid } from "./schemas.ts";

/**
 * What the plans of iterations did for pages that came back. Such a plan stays in its iteration, and
 * its finished steps count as long as the pages say the same.
 */

export interface EarlierWork extends Pick<CameBack, "said" | "measuredSince"> {
  readonly iteration: Pick<Iteration, "id" | "number">;
  /** The title of the plan. */
  readonly title: string;
  readonly steps: readonly PlanStep[];
}

export const saidNow = (
  pages: readonly Pick<Page, "slug" | "title" | "summary" | "body">[],
): WhatPagesSaid =>
  Object.fromEntries(pages.map((p) => [p.slug, pageFingerprint(p)]));

export const saysTheSame = (a: WhatPagesSaid, b: WhatPagesSaid): boolean =>
  Object.keys(a).length === Object.keys(b).length &&
  Object.entries(a).every(([slug, text]) => b[slug] === text);

/** The plan of an iteration. An older one only lists the finished steps, by chain and by page. */
export function earlierPlanIn(iteration: Iteration): EarlierPlan | undefined {
  const { plan, chains = [], pageSteps = {} } = artifactsOf(iteration);
  const known = new Set(plan?.steps.map((s) => s.id));
  const listed = [
    ...chains.flatMap((c) =>
      c.steps.map((s) => ({ ...s, carriesOut: c.pages })),
    ),
    ...Object.entries(pageSteps).flatMap(([page, ids]) =>
      ids.map((id) => ({ id, title: id, carriesOut: [page] })),
    ),
  ].filter((s) => !known.has(s.id));
  const byId = new Map(
    listed.map((s): [string, PlanStep] => [
      s.id,
      { description: "", status: "done", ...s },
    ]),
  );
  if (!plan && byId.size === 0) return undefined;
  return {
    title: `Plan of iteration #${iteration.number}`,
    ...{ intent: "", constraints: [], invariants: [], checks: [] },
    ...plan,
    steps: [...(plan?.steps ?? []), ...byId.values()],
  };
}

/** What earlier plans did for a chain or a page that came back, with the newest one at the end. */
export function earlierWorkOf(
  page: string,
  state: {
    readonly iterations: readonly Iteration[];
    readonly records: CollectionRecordsMap;
  },
): readonly EarlierWork[] {
  const plan = state.records.plan?.[0]?.data as unknown as
    | ExecutablePlan
    | undefined;
  // Another chain can have needed a step too, so that it was done later.
  const isDoneNow = (id: string) =>
    plan?.archivedSteps?.some((s) => s.id === id) ||
    plan?.steps.some((s) => s.id === id && s.status === "done");
  return state.iterations
    .flatMap((iteration) =>
      (artifactsOf(iteration).cameBack ?? [])
        .filter((c) => c.page === page)
        .map((c) => ({ ...c, from: iteration })),
    )
    .sort((a, b) => a.at.localeCompare(b.at))
    .map(({ from, said, measuredSince, steps }) => {
      const earlier = earlierPlanIn(from);
      return {
        iteration: { id: from.id, number: from.number },
        title: earlier?.title ?? "",
        ...{ said, measuredSince },
        steps: (earlier?.steps ?? [])
          .filter((s) => steps.includes(s.id))
          .map((s) =>
            s.status !== "done" && isDoneNow(s.id)
              ? { ...s, status: "done" as const }
              : s,
          ),
      };
    });
}

/** The iteration with the plan that a page is about, if it came back. Such a plan is over. */
export const iterationOfPlanPage = (
  page: Pick<Page, "slug" | "pageType">,
  iterations: readonly Iteration[],
): Iteration | undefined =>
  page.pageType === "executable-plan"
    ? iterations.find((it) =>
        artifactsOf(it).cameBack?.some((c) => c.page === page.slug),
      )
    : undefined;

/** The page of the current plan. One that came back is about the plan of its iteration. */
export const planPageIn = <P extends Pick<Page, "slug" | "pageType">>(state: {
  readonly pages: readonly P[];
  readonly iterations: readonly Iteration[];
}): P | undefined =>
  state.pages.find(
    (p) =>
      p.pageType === "executable-plan" &&
      !iterationOfPlanPage(p, state.iterations),
  );
