import type {
  CollectionRecordsMap,
  Page,
  Task,
} from "../../../../model/index.ts";
import { type Decision, decisionOfTask } from "../../model/decisions/index.ts";
import { grillingOf } from "../../model/grilling/index.ts";
import { MEASURE_ORIGIN, type Measure } from "../../model/impact/index.ts";
import { PLAN_STEP_ORIGIN, type PlanStep } from "../../model/plans/index.ts";

/** What has to end before pages can leave with what belongs to them. */

const NOTHING = "Nothing was changed.";

/** Names whatever an agent works on, or is about to. */
export function checkNobodyWorks(
  {
    openTasks,
    records,
  }: {
    readonly openTasks: readonly Task[];
    readonly records: CollectionRecordsMap;
  },
  leaving: {
    readonly pages: readonly Pick<Page, "slug">[];
    readonly steps: readonly PlanStep[];
    readonly measures: readonly Measure[];
    readonly decisions: readonly Pick<Decision, "id" | "title">[];
  },
): void {
  for (const task of openTasks) {
    const { kind, id } = task.origin ?? {};
    const step =
      kind === PLAN_STEP_ORIGIN && leaving.steps.find((s) => s.id === id);
    const measure =
      kind === MEASURE_ORIGIN && leaving.measures.find((m) => m.id === id);
    const decision = leaving.decisions.find(
      (d) => d.id === decisionOfTask(task),
    );
    const what =
      (step && `step "${step.title}"`) ||
      (measure && `measure "${measure.name}"`) ||
      (decision && `decision "${decision.title}"`);
    if (what) {
      throw new Error(
        `An agent works on the ${what}, or is about to. Wait until the task ${task.id} is done, or withdraw it. ${NOTHING}`,
      );
    }
  }
  const grilled = leaving.pages.find(
    (p) => grillingOf(records, p.slug)?.status === "running",
  );
  if (grilled) {
    throw new Error(
      `The page "${grilled.slug}" is being grilled. Stop the grilling, or wait until it ends. ${NOTHING}`,
    );
  }
}

/** A step that stays would wait for one that nobody does any more. */
export function checkOrder(
  steps: readonly PlanStep[],
  leaving: readonly PlanStep[],
  /** What happens to the earlier step, and what to do about it. */
  why: string,
): void {
  for (const step of steps) {
    if (step.status === "done" || leaving.includes(step)) continue;
    const before = leaving.find((s) => step.dependsOn?.includes(s.id));
    if (before) {
      throw new Error(
        `The step "${step.title}" stays in the plan, and it depends on the step "${before.title}", which is not done and ${why} ${NOTHING}`,
      );
    }
  }
}
