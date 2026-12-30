import type { TaskOriginHandler } from "../../../../../model/index.ts";
import {
  applyResult,
  dependenciesOf,
  isReview,
  openAgain,
  planOf,
  planStepOrigin,
  stepTask,
} from "../../../model/plans/index.ts";

/** Persists the result in the plan and sends a review back if another round can run. */
export const planStepTasks: TaskOriginHandler = {
  ...planStepOrigin,
  saveResult: async (stepId, result, { records, upsertRecord }) => {
    const plan = planOf(records.plan);
    if (!plan || result.kind === "closed") return;
    await upsertRecord("plan", "default", {
      ...plan,
      steps: plan.steps.map((s) =>
        s.id === stepId ? applyResult(s, result) : s,
      ),
      updatedAt: result.at,
    });
  },

  afterFailure: async (stepId, { records, upsertRecord, agentOf, isBusy }) => {
    const before = planOf(records.plan);
    const step = before?.steps.find((s) => s.id === stepId);
    if (!before || !step || !isReview(step)) return [];
    const { max, sent } = step.rounds ?? { max: 0, sent: [] };
    if (sent.length >= max) return [];
    const opened = openAgain(before, stepId);
    if (!opened) return [];
    const { plan, about } = opened;
    const again = [...about, stepId];
    // Somebody has to decide if a step cannot start, or if the user put it on hold.
    const canStart = about.every(
      (id) =>
        !isBusy(id) &&
        before.steps.find((s) => s.id === id)?.status !== "on-hold" &&
        dependenciesOf(plan, id).every(
          (d) => d.done || again.includes(d.id) || isBusy(d.id),
        ),
    );
    if (!canStart) return [];
    await upsertRecord("plan", "default", {
      ...plan,
      updatedAt: new Date().toISOString(),
    });
    return plan.steps
      .filter((s) => again.includes(s.id))
      .map((s) => stepTask(plan, s, agentOf(s.id)));
  },
};
