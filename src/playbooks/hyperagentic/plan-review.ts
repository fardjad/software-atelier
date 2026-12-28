import { HYPERAGENTIC_ROLES } from "./roles.ts";
import type { PlanStep } from "./schemas.ts";

const REVIEWER = "reviewer";
const CHANGES_CODE = new Set(
  HYPERAGENTIC_ROLES.roles?.filter((r) => r.editsProjectFiles).map((r) => r.id),
);

export const isReview = (step: Pick<PlanStep, "role">): boolean =>
  step.role === REVIEWER;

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
