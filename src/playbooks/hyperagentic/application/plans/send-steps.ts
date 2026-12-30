import type { Atelier } from "../../../../application/index.ts";
import type { NewTask, Signal } from "../../../../model/index.ts";
import {
  dependenciesOf,
  type ExecutablePlan,
  isReview,
  PLAN_STEP_ORIGIN,
  stepTask,
} from "../../model/plans/index.ts";

export interface PlanDispatchInput {
  readonly stepIds?: readonly string[];
  /** The agents that the user chose, by step. The plan does not keep them. */
  readonly agents?: Readonly<Record<string, string>>;
  /** How often the findings of each review go back by themselves. */
  readonly maxRounds?: number;
}

type ExecutionOf = (id: string) => Promise<string | undefined>;

export async function dispatchPlan(
  atelier: Pick<
    Atelier,
    | "runExclusive"
    | "getRecord"
    | "emitSignal"
    | "findOpenSeries"
    | "listUnfinishedOrigins"
    | "upsertRecord"
  >,
  markPlanAsExecuted: () => Promise<void>,
  { stepIds, agents, maxRounds = 0 }: PlanDispatchInput,
  beginExecution: () => ExecutionOf,
) {
  if (!Number.isInteger(maxRounds) || maxRounds < 0) {
    return {
      error: "The number of rounds has to be 0 or more",
      kind: "invalid" as const,
    };
  }
  return atelier.runExclusive(async () => {
    const rec = await atelier.getRecord("plan", "default");
    if (!rec) return { error: "No Plan saved", kind: "not-found" as const };
    return sendSteps(
      atelier,
      markPlanAsExecuted,
      rec.data as unknown as ExecutablePlan,
      {
        ...(stepIds ? { stepIds } : {}),
        agents: agents ?? {},
        executionOf: beginExecution(),
        maxRounds,
      },
    );
  });
}

interface MissingStep {
  readonly stepId: string;
  readonly title: string;
  readonly needs: string;
}

/** Creates a task for each of these steps, or for all that are open, unless it has one. */
export async function sendSteps(
  atelier: Pick<
    Atelier,
    "emitSignal" | "findOpenSeries" | "listUnfinishedOrigins" | "upsertRecord"
  >,
  markPlanAsExecuted: () => Promise<void>,
  plan: ExecutablePlan,
  options: {
    readonly stepIds?: readonly string[];
    readonly agents: Readonly<Record<string, string>>;
    readonly executionOf: ExecutionOf;
    /** For reviews that are not tried again. Those keep their limit and their rounds. */
    readonly maxRounds?: number;
    /** Whether the plan was changed and has to be saved. */
    readonly changed?: boolean;
  },
): Promise<
  | {
      readonly error: string;
      readonly kind: "invalid";
      readonly missing: readonly MissingStep[];
    }
  | { readonly signal: Signal; readonly missing: readonly MissingStep[] }
> {
  const { agents } = options;
  const selected = options.stepIds ? new Set(options.stepIds) : null;
  const busy = new Set(await atelier.listUnfinishedOrigins(PLAN_STEP_ORIGIN));
  let steps = plan.steps.filter(({ id, status = "pending" }) => {
    if (busy.has(id) || status === "done" || status === "on-hold") {
      return false;
    }
    // A step that failed, or lost its task while it waited, runs only if the user asks for it.
    return selected
      ? selected.has(id)
      : status === "pending" || status === "in-progress";
  });
  // A step whose dependency nobody is going to do could never start.
  const missing: MissingStep[] = [];
  for (let found = true; found; ) {
    const sent = new Set(steps.map((s) => s.id));
    const kept = steps.filter((step) => {
      const first = dependenciesOf(plan, step.id).find(
        (d) => !d.done && !busy.has(d.id) && !sent.has(d.id),
      );
      if (first) {
        missing.push({
          stepId: step.id,
          title: step.title,
          needs: first.title,
        });
      }
      return !first;
    });
    found = kept.length < steps.length;
    steps = kept;
  }
  if (steps.length === 0) {
    const [first] = missing;
    return {
      kind: "invalid",
      error: first
        ? `"${first.title}" needs "${first.needs}" first, which is not done.`
        : "No step to execute that an agent does not already have",
      missing,
    };
  }
  const ids = new Set(steps.map((s) => s.id));
  const executions = new Map<string, string | undefined>();
  for (const { id } of steps) {
    executions.set(id, await options.executionOf(id));
  }
  const { maxRounds } = options;
  const startsRounds = new Set<string>();
  if (maxRounds !== undefined) {
    for (const s of steps) {
      if (!isReview(s)) continue;
      const before = await atelier.findOpenSeries({
        kind: PLAN_STEP_ORIGIN,
        id: s.id,
      });
      if (!s.rounds || !before || before !== executions.get(s.id)) {
        startsRounds.add(s.id);
      }
    }
  }
  if (
    options.changed ||
    startsRounds.size > 0 ||
    steps.some((s) => s.status === "blocked" || s.status === "waiting")
  ) {
    await atelier.upsertRecord(
      "plan",
      {
        ...plan,
        steps: plan.steps.map((s) => {
          if (!ids.has(s.id)) return s;
          const {
            note: _note,
            waitsFor: _waitsFor,
            alsoWaitsFor: _alsoWaitsFor,
            ...rest
          } = s;
          return {
            ...rest,
            status: "pending",
            ...(startsRounds.has(s.id)
              ? { rounds: { max: maxRounds ?? 0, sent: [] } }
              : {}),
          };
        }),
        updatedAt: new Date().toISOString(),
      },
      "default",
    );
  }
  const tasks: NewTask[] = [];
  for (const s of steps) {
    const execution = executions.get(s.id);
    tasks.push({
      ...stepTask(plan, s, agents[s.id]),
      ...(execution ? { series: execution } : {}),
    });
  }
  const signal = await atelier.emitSignal({
    signalTarget: "workspace",
    tasks,
  });
  await markPlanAsExecuted();
  return { signal, missing };
}
