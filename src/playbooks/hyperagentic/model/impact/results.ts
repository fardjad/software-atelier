import type { Goal, Measure, MeasureResult } from "./schemas.ts";

/** Which results count, and what they say about the goal. */

export type MeasureState = "met" | "not-met" | "waits" | "not-measured";

export interface MeasuredGoal {
  readonly measure: Measure;
  readonly state: MeasureState;
  /** The last result that counts. */
  readonly result?: MeasureResult;
}

/** Whether a result for one goal also says something about the other. */
const asksForTheSame = (a: Goal, b: Goal): boolean =>
  a.kind === "number"
    ? b.kind === "number" && a.unit === b.unit
    : b.kind === "text" && a.text === b.text;

export function isMet(goal: Goal, result: MeasureResult): boolean {
  if (goal.kind === "number" && typeof result.value === "number") {
    return goal.compare === "at-most"
      ? result.value <= goal.value
      : result.value >= goal.value;
  }
  return "met" in result && result.met;
}

/** `since` is when the work was done. An earlier result shows how it was before. */
export function measuredGoal(
  measure: Measure,
  since: string,
  now = new Date().toISOString(),
): MeasuredGoal {
  const { goal, notBefore = "", results } = measure;
  const result = results
    .filter(
      (r) => r.at >= since && r.at >= notBefore && asksForTheSame(goal, r.goal),
    )
    .sort((a, b) => a.at.localeCompare(b.at))
    .at(-1);
  if (!result) {
    return { measure, state: notBefore > now ? "waits" : "not-measured" };
  }
  return { measure, result, state: isMet(goal, result) ? "met" : "not-met" };
}

export interface ResultInput {
  readonly value: number | string;
  readonly unit?: string | undefined;
  readonly met?: boolean | undefined;
  readonly evidence?: string | undefined;
}

/** Checks a result against the goal of its measure. */
export function resultFor(
  { name, goal }: Pick<Measure, "name" | "goal">,
  { value, unit = "", met, evidence = "" }: ResultInput,
  at: string,
): MeasureResult {
  if (goal.kind === "text") {
    if (typeof value !== "string" || met === undefined) {
      throw new Error(
        `The goal of "${name}" is a text. Its result needs a text as its value, and \`met\`, which says if the goal is met.`,
      );
    }
    return { goal, value, met, at, evidence };
  }
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(
      `The goal of "${name}" is a number, so its result has to be one as well.`,
    );
  }
  if (unit.trim() !== goal.unit) {
    throw new Error(
      `The goal of "${name}" is ${goal.unit ? `in "${goal.unit}"` : "a number without a unit"}, and the result is ${unit.trim() ? `in "${unit.trim()}"` : "without a unit"}. Convert it, and say the unit.`,
    );
  }
  return { goal, value, at, evidence };
}

export function goalText(goal: Goal): string {
  if (goal.kind === "text") return goal.text;
  const limit = goal.compare === "at-most" ? "At most" : "At least";
  return [limit, goal.value, goal.unit].filter((t) => t !== "").join(" ");
}

export const resultText = ({ goal, value }: MeasureResult): string =>
  goal.kind === "number" && goal.unit ? `${value} ${goal.unit}` : `${value}`;
