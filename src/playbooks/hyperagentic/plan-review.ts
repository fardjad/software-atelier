import { HYPERAGENTIC_AGENTS } from "./agents.ts";
import type { PlanStep } from "./schemas.ts";

const REVIEW = "review";
const CHANGES_CODE = new Set(
  HYPERAGENTIC_AGENTS.capabilities
    ?.filter((c) => c.editsProjectFiles)
    .map((c) => c.id),
);

/** Whether code steps are going to run, and no review is. A step on hold does not run. */
export function lacksReview(
  steps: readonly Pick<PlanStep, "capability" | "status">[],
): boolean {
  const upcoming = steps.filter(
    (s) => s.status !== "done" && s.status !== "on-hold",
  );
  return (
    upcoming.some((s) => s.capability && CHANGES_CODE.has(s.capability)) &&
    !upcoming.some((s) => s.capability === REVIEW)
  );
}
