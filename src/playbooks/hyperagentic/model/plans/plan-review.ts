import { roleIdOf } from "../decisions/index.ts";
import { PLAN_ROLES, reviewerRole } from "./roles.ts";
import type { ExecutablePlan, PlanStep } from "./schemas.ts";

const CHANGES_CODE = new Set(
  PLAN_ROLES.filter((r) => r.editsProjectFiles).map(roleIdOf),
);

export const isReview = (step: Pick<PlanStep, "role">): boolean =>
  step.role === roleIdOf(reviewerRole);

/** What whoever writes a plan has to know about several reviews. */
export const REVIEW_ORDER_RULE =
  "If two reviews look at the same step, one depends on the other, so that they cannot find something in it at the same time. A review looks at the steps that it depends on, also through other steps, up to an earlier review. If it has `carriesOut`, it only looks at those of them that are for these pages, so a review of several problems names all of them.";

type StepsById = ReadonlyMap<string, PlanStep>;

/** The steps that a step waits for, directly or through others. It does not go past `stopsAt`. */
function stepsBefore(
  step: PlanStep,
  byId: StepsById,
  stopsAt: (earlier: PlanStep) => boolean = () => false,
): ReadonlySet<PlanStep> {
  const found = new Set<PlanStep>();
  const add = ({ dependsOn }: PlanStep) => {
    for (const id of dependsOn ?? []) {
      const earlier = byId.get(id);
      if (earlier && !stopsAt(earlier)) found.add(earlier);
    }
  };
  add(step);
  // A set also visits what is added while it is walked.
  for (const earlier of found) add(earlier);
  return found;
}

/**
 * The steps that a review looks at: those that it waits for, up to an earlier review. If it names
 * pages, only the steps for one of them. The others only decide when it can start. An older plan
 * names no pages.
 */
export function reviewScope(
  review: PlanStep,
  byId: StepsById,
): readonly PlanStep[] {
  const reached = [...stepsBefore(review, byId, isReview)];
  const pages = new Set(review.carriesOut);
  return pages.size === 0
    ? reached
    : reached.filter((s) => s.carriesOut?.some((page) => pages.has(page)));
}

export interface ReviewOverlap {
  /** The one that comes first in the plan. */
  readonly first: PlanStep;
  readonly second: PlanStep;
  /** A step that both look at. */
  readonly step: PlanStep;
}

/**
 * The pairs of reviews that look at the same step, and that do not wait for each other. Finished,
 * archived, and skipped steps do not count.
 */
export function overlappingReviews({
  steps,
  archivedSteps = [],
}: Pick<ExecutablePlan, "steps" | "archivedSteps">): readonly ReviewOverlap[] {
  // A review can wait for another one through an archived step.
  const byId = new Map([...archivedSteps, ...steps].map((s) => [s.id, s]));
  const open = steps.filter(
    (s) => s.status !== "done" && s.status !== "on-hold",
  );
  const reviews = open.filter(isReview).map((review) => ({
    review,
    before: stepsBefore(review, byId),
    scope: new Set(reviewScope(review, byId)),
  }));
  return reviews.flatMap((a, i) =>
    reviews.slice(i + 1).flatMap((b) => {
      if (a.before.has(b.review) || b.before.has(a.review)) return [];
      const step = open.find((s) => a.scope.has(s) && b.scope.has(s));
      return step ? [{ first: a.review, second: b.review, step }] : [];
    }),
  );
}

/** Whether code steps are going to run, and no review is. A step on hold does not run. */
export function lacksReview(
  steps: readonly Pick<PlanStep, "role" | "status">[],
): boolean {
  const upcoming = steps.filter(
    (s) => s.status !== "done" && s.status !== "on-hold",
  );
  return (
    upcoming.some((s) => s.role && CHANGES_CODE.has(s.role)) &&
    !upcoming.some(isReview)
  );
}
