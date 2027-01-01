import { describe, expect, test } from "bun:test";
import { measuredGoal, resultFor } from "./results.ts";
import type { Goal, Measure, MeasureResult } from "./schemas.ts";

const SIZE: Goal = {
  ...{ kind: "number", compare: "at-most" },
  ...{ value: 10, unit: "KB" },
};
const CALM: Goal = { kind: "text", text: "Nobody complains" };

const measure = (goal: Goal, more: Partial<Measure> = {}): Measure => ({
  ...{ id: "m", page: "impact", name: "M", goal, results: [] },
  ...more,
});
/** A result from this day in January. */
const on = (day: string, input: object, goal: Goal = SIZE): MeasureResult =>
  resultFor(
    { name: "M", goal },
    { unit: goal.kind === "number" ? goal.unit : undefined, ...input } as never,
    `2027-01-${day}T12:00:00.000Z`,
  );

describe("the state of a measure", () => {
  const SINCE = "2027-01-10T00:00:00.000Z";
  const NOW = "2027-01-20T00:00:00.000Z";
  const stateOf = (goal: Goal, more: Partial<Measure>) =>
    measuredGoal(measure(goal, more), SINCE, NOW).state;

  test("a number is compared with the goal, and the last result counts", () => {
    const results = [on("11", { value: 12 }), on("12", { value: 10 })];
    expect(stateOf(SIZE, { results })).toBe("met");
    expect(stateOf(SIZE, { results: results.slice(0, 1) })).toBe("not-met");
    const atLeast: Goal = { ...SIZE, compare: "at-least" };
    expect(
      stateOf(atLeast, { results: [on("11", { value: 9 }, atLeast)] }),
    ).toBe("not-met");
  });

  test("for a text, whoever measured says if it is met", () => {
    const said = (met: boolean) =>
      stateOf(CALM, { results: [on("11", { value: "Two calls", met }, CALM)] });
    expect(said(true)).toBe("met");
    expect(said(false)).toBe("not-met");
  });

  test("a result from before the work does not count", () => {
    expect(stateOf(SIZE, { results: [] })).toBe("not-measured");
    expect(stateOf(SIZE, { results: [on("09", { value: 3 })] })).toBe(
      "not-measured",
    );
  });

  test("it waits for its day, and an earlier result does not count", () => {
    const results = [on("14", { value: 3 })];
    expect(stateOf(SIZE, { results, notBefore: "2027-01-25" })).toBe("waits");
    expect(stateOf(SIZE, { results, notBefore: "2027-01-15" })).toBe(
      "not-measured",
    );
    expect(stateOf(SIZE, { results, notBefore: "2027-01-14" })).toBe("met");
  });

  test("a changed number is compared again, and another question needs a new result", () => {
    const results = [on("11", { value: 8 })];
    expect(stateOf({ ...SIZE, value: 5 }, { results })).toBe("not-met");
    expect(stateOf({ ...SIZE, unit: "MB" }, { results })).toBe("not-measured");
    expect(stateOf(CALM, { results })).toBe("not-measured");
    const calm = [on("11", { value: "Yes", met: true }, CALM)];
    const louder: Goal = { ...CALM, text: "Somebody is happy" };
    expect(stateOf(louder, { results: calm })).toBe("not-measured");
  });
});

test("a result has to fit its goal", () => {
  expect(() => on("11", { value: 3, unit: "MB" })).toThrow('in "KB"');
  expect(() => on("11", { value: 3, unit: undefined })).toThrow("Convert it");
  expect(() => on("11", { value: "3" })).toThrow("is a number");
  expect(() => on("11", { value: 3, met: true }, CALM)).toThrow("is a text");
  expect(() => on("11", { value: "Yes" }, CALM)).toThrow("`met`");
});
