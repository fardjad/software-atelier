import { describe, expect, test } from "bun:test";
import type { RecordSaveContext } from "../../../../model/index.ts";
import { checkMeasure, MEASURES_COLLECTION } from "./measures.ts";

const GOAL = { kind: "number", compare: "at-most", value: 10, unit: "KB" };
const result = (value: number, more: object = {}) => ({
  ...{ goal: GOAL, value, at: "2027-01-02T00:00:00.000Z", evidence: "" },
  ...more,
});
const MEASURE = { id: "size", page: "impact", name: "Size", goal: GOAL };
const SAM = { actorId: "sam", name: "Sam", kind: "cli" };

/** What is saved, if the measure had these fields before. */
function save(input: object, before?: object) {
  const validate = (data: object) =>
    MEASURES_COLLECTION.validate({ ...MEASURE, ...data });
  const ctx = {
    input: { ...MEASURE, ...input },
    data: validate(input),
    previous: before ? { id: "size", data: validate(before) } : null,
    pages: [{ slug: "impact", phase: "impact", pageType: "impact" }],
    actor: SAM,
  } as unknown as RecordSaveContext;
  return checkMeasure(ctx, () => false);
}

describe("saving a measure", () => {
  const before = { results: [result(12), result(8)] };

  test("keeps the results, and never changes or removes one", () => {
    expect(save({ name: "Weight" }, before)).toMatchObject({
      name: "Weight",
      results: [{ value: 12 }, { value: 8 }],
    });
    for (const results of [
      [],
      [result(12)],
      [result(8), result(12)],
      [result(12), result(7)],
    ]) {
      expect(() => save({ results }, before)).toThrow("Results are only added");
    }
  });

  test("adds a result with its time and its author, whatever the caller says", () => {
    const claimed = result(7, { by: { ...SAM, name: "Ann" } });
    const { results } = save(
      { results: [...before.results, claimed] },
      before,
    ) as { results: { value: number; at: string; by?: object }[] };
    expect(results.slice(0, 2)).toMatchObject(before.results);
    expect(results[2]).toMatchObject({ value: 7, by: SAM });
    expect(results[2]?.at).not.toBe(claimed.at);
  });

  test("refuses a result for another goal", () => {
    const other = result(7, { goal: { ...GOAL, unit: "MB" } });
    expect(() => save({ results: [other] })).toThrow("At most 10 KB");
    const text = { kind: "text", text: "Small" };
    expect(() => save({ results: [result(7, { goal: text })] })).toThrow();
  });

  test("a new result replaces the note about the last try", () => {
    const failed = { lastTry: { at: "2027-01-03", reason: "No access" } };
    expect(save({ name: "Weight" }, failed)).toMatchObject(failed);
    expect(save({ results: [result(7)] }, failed).lastTry).toBeUndefined();
  });

  test("needs a page in the phase Impact", () => {
    expect(() => save({ page: "gone" })).toThrow('no page "gone"');
  });
});
