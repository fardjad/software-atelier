import { expect, test } from "bun:test";
import { ASSESSMENT_COLLECTION, MEASURES_COLLECTION } from "./collections.ts";

test("search reads the summary of the assessment, and the name and result of a measure", () => {
  expect(
    ASSESSMENT_COLLECTION.summarize(
      { summary: "Onboarding takes one day less." },
      "default",
    ).searchText,
  ).toBe("Onboarding takes one day less.");
  const { title, searchText } = MEASURES_COLLECTION.summarize(
    { name: "Support tickets", target: "<= 5", observed: "3" },
    "m-tickets",
  );
  expect(title).toBe("Support tickets");
  expect(searchText).toBe("<= 5\n3");
});

test("a measure has one of the known results", () => {
  const measure = {
    id: "complaints",
    name: "Complaints per week",
    target: "0",
    observed: "1",
    status: "at-risk",
  };
  expect(MEASURES_COLLECTION.validate(measure)).toEqual(measure);
  expect(() =>
    MEASURES_COLLECTION.validate({ ...measure, status: "unknown" }),
  ).toThrow("status");
});
