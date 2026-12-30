import { awaitedRecords, waitingFor } from "../../../../../model/index.ts";
import {
  type ExecutablePlan,
  leftBehind,
  openAgain,
  PLAN_STEP_ORIGIN,
  type PlanStepStatus,
} from "../../../model/plans/index.ts";
import {
  dispatchPlan,
  type PlanDispatchInput,
  sendSteps,
} from "../send-steps.ts";
import type { FinishStepAtelier, GrillingMarks } from "./ports/atelier.ts";

export interface StepResultInput {
  status: PlanStepStatus;
  note?: string;
}

export async function finishStep(
  atelier: Pick<
    FinishStepAtelier,
    "runExclusive" | "getRecord" | "upsertRecord"
  >,
  stepId: string,
  body: StepResultInput,
) {
  return atelier.runExclusive(async () => {
    const rec = await atelier.getRecord("plan", "default");
    if (!rec) return { error: "No Plan saved", kind: "not-found" as const };
    const plan = rec.data as unknown as ExecutablePlan;
    const now = new Date().toISOString();
    const nextSteps = plan.steps.map(({ waitsFor, alsoWaitsFor, ...s }) =>
      s.id === stepId
        ? {
            ...s,
            status: body.status,
            ...(body.note !== undefined ? { note: body.note } : {}),
            ...(body.status === "done" ? { completedAt: now } : {}),
          }
        : { ...s, ...waitingFor(awaitedRecords({ waitsFor, alsoWaitsFor })) },
    );
    const saved = await atelier.upsertRecord(
      "plan",
      {
        ...(plan as unknown as Record<string, unknown>),
        steps: nextSteps,
        updatedAt: now,
      },
      "default",
    );
    return saved;
  });
}

/** A step that is tried again stays in its execution if it still has one. */
export function retrySteps(
  atelier: FinishStepAtelier,
  grilling: GrillingMarks,
  input: PlanDispatchInput,
) {
  return dispatchPlan(
    atelier,
    grilling.markPlanAsExecuted,
    input,
    () => (id) => atelier.findOpenSeries({ kind: PLAN_STEP_ORIGIN, id }),
  );
}

export async function sendBackReview(
  atelier: FinishStepAtelier,
  grilling: GrillingMarks,
  id: string,
  agents: Readonly<Record<string, string>>,
) {
  return atelier.runExclusive(async () => {
    const rec = await atelier.getRecord("plan", "default");
    if (!rec) return { error: "No Plan saved", kind: "not-found" as const };
    const before = rec.data as unknown as ExecutablePlan;
    const busy = await atelier.listUnfinishedOrigins(PLAN_STEP_ORIGIN);
    if (busy.includes(id)) {
      return {
        error: "An agent already has this step.",
        kind: "conflict" as const,
      };
    }
    const opened = openAgain(before, id);
    if (!opened) {
      return {
        error: "This step has no findings to send back.",
        kind: "invalid" as const,
      };
    }
    const { plan, about } = opened;
    const execution = await atelier.findOpenSeries({
      kind: PLAN_STEP_ORIGIN,
      id,
    });
    const isBusy = (step: string) => busy.includes(step);
    return await sendSteps(atelier, grilling.markPlanAsExecuted, plan, {
      stepIds: [...about, id, ...leftBehind(plan, id, isBusy)],
      agents,
      executionOf: async () => execution,
      changed: true,
    });
  });
}
