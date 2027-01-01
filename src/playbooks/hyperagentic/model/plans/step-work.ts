import { isReview } from "./plan-review.ts";
import type { PlanStep } from "./schemas.ts";

/** What the chains of closed iterations say about a plan. */
export interface ArchivedPlanWork {
  hasStep(id: string): boolean;
  carriedOut(page: string, step: string): boolean;
}

/** The steps that count for some pages, together with the reviews of these steps. */
export function stepsOf(
  all: readonly PlanStep[],
  carriesOne: (step: PlanStep) => boolean,
): readonly PlanStep[] {
  const byId = new Map(all.map((s) => [s.id, s]));
  const before = (step: PlanStep) =>
    (step.dependsOn ?? []).flatMap((id) => byId.get(id) ?? []);
  // Without a review, each step stands for itself.
  const reviews = all.filter(isReview);
  if (reviews.length === 0) {
    return all.filter((step) => step.carriesOut?.length && carriesOne(step));
  }
  const isReviewedByOther = (step: PlanStep, review: PlanStep) =>
    reviews.some((r) => r !== review && r.dependsOn?.includes(step.id));

  const counts = (step: PlanStep, seen: ReadonlySet<string>): boolean => {
    if (step.carriesOut?.length) return carriesOne(step);
    if (!isReview(step) || seen.has(step.id)) return false;
    const onTheWay = new Set([...seen, step.id]);
    const direct = before(step);
    if (direct.some((s) => counts(s, onTheWay))) return true;
    // Work that comes before the reviewed steps, unless another review looks at it.
    const reached = new Set(direct);
    for (const s of reached)
      for (const earlier of before(s)) reached.add(earlier);
    return [...reached].some(
      (s) =>
        !direct.includes(s) &&
        !isReview(s) &&
        !isReviewedByOther(s, step) &&
        counts(s, onTheWay),
    );
  };
  return all.filter((step) => counts(step, new Set()));
}

/** A step that stays no longer carries out pages that are gone. Another page can get their slugs. */
export const withoutPages = (
  step: PlanStep,
  isGone: (page: string) => boolean,
): PlanStep =>
  step.carriesOut?.some(isGone)
    ? { ...step, carriesOut: step.carriesOut.filter((p) => !isGone(p)) }
    : step;

/** Whether a step carries out this page, and not an archived one that had the same slug. */
export const carriesOut = (
  step: PlanStep,
  page: string,
  archive: ArchivedPlanWork,
): boolean =>
  Boolean(step.carriesOut?.includes(page)) &&
  !archive.carriedOut(page, step.id);
