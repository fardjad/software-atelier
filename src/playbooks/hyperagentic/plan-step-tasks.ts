import type { TaskResult, TaskSourceHandler } from "../../model/index.ts";
import type { ExecutablePlan, PlanStep } from "./schemas.ts";

export const PLAN_STEP_SOURCE = "plan-step";

/** Saves what came of the work on a plan step in the plan. */
export const planStepTasks: TaskSourceHandler = {
  kind: PLAN_STEP_SOURCE,
  // Acknowledging a whole request does not say that each of its steps is done.
  ackMeansDone: false,
  collection: "plan",

  needs: (stepId, records) => {
    const plan = planOf(records.plan);
    const step = plan?.steps.find((s) => s.id === stepId);
    return {
      ...(step?.capability ? { capability: step.capability } : {}),
      dependencies: dependenciesOf(plan, stepId),
    };
  },

  overview: (records) => {
    const plan = planOf(records.plan);
    return [...(plan?.archivedSteps ?? []), ...(plan?.steps ?? [])].map(
      ({ id, title, status = "pending", dependsOn = [], note, result }) => ({
        id,
        title,
        status: status === "pending" ? "todo" : status,
        dependsOn,
        ...(result || status === "done"
          ? { result: { ...(note ? { summary: note } : {}), ...result } }
          : {}),
      }),
    );
  },

  wantsResult: (stepId, records) => {
    const step = planOf(records.plan)?.steps.find((s) => s.id === stepId);
    return Boolean(step && step.status !== "done" && step.status !== "on-hold");
  },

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
};

/** The steps that come first. One that was archived is done, and one that was removed is not. */
export function dependenciesOf(plan: ExecutablePlan | undefined, id: string) {
  const step = plan?.steps.find((s) => s.id === id);
  return (step?.dependsOn ?? []).map((dep) => {
    const active = plan?.steps.find((s) => s.id === dep);
    const archived = plan?.archivedSteps?.find((s) => s.id === dep);
    return {
      id: dep,
      title: (active ?? archived)?.title ?? dep,
      done: active ? active.status === "done" : archived !== undefined,
    };
  });
}

function planOf(
  records: Parameters<TaskSourceHandler["wantsResult"]>[1][string] | undefined,
): ExecutablePlan | undefined {
  return records?.[0]?.data as unknown as ExecutablePlan | undefined;
}

function applyResult(step: PlanStep, result: TaskResult): PlanStep {
  const { waitsFor: _waitsFor, note, result: _result, ...rest } = step;
  const { next, changes, taskId } = result;
  const own = {
    ...(next ? { next } : {}),
    ...(changes ? { changes } : {}),
    ...(taskId ? { taskId } : {}),
  };
  const reason = result.summary ? { note: result.summary } : {};
  switch (result.kind) {
    case "done":
      return {
        ...rest,
        ...reason,
        result: own,
        status: "done",
        completedAt: result.at,
      };
    case "failed":
      return { ...rest, ...reason, result: own, status: "blocked" };
    case "waiting":
      return {
        ...rest,
        ...reason,
        status: "waiting",
        ...(result.waitsFor ? { waitsFor: result.waitsFor } : {}),
      };
    case "skipped":
      return { ...rest, ...reason, status: "pending" };
    default:
      return { ...rest, ...(note ? { note } : {}), status: "pending" };
  }
}
