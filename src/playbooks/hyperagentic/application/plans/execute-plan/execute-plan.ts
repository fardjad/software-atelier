import { dispatchPlan, type PlanDispatchInput } from "../send-steps.ts";
import type { ExecutePlanAtelier, GrillingMarks } from "./ports/atelier.ts";

export function executePlan(
  atelier: ExecutePlanAtelier,
  grilling: GrillingMarks,
  input: PlanDispatchInput,
) {
  return dispatchPlan(atelier, grilling.markPlanAsExecuted, input, () => {
    const execution = `exe-${crypto.randomUUID().slice(0, 8)}`;
    return async () => execution;
  });
}
