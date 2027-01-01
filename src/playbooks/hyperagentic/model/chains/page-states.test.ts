import { describe, expect, test } from "bun:test";
import type { AlignmentEvalContext, Page } from "../../../../model/index.ts";
import {
  evaluatePageStates,
  groupByProblem,
  pagesWithoutWork,
} from "./page-states.ts";

const page = (
  slug: string,
  phase: string,
  pageType = "note",
  dependsOn: readonly string[] = [],
  body = `About ${slug}`,
): Page => ({
  ...{ slug, phase, pageType, dependsOn, body, title: slug },
  ...{ summary: "", order: 1, updatedAt: "" },
});

/** Two problems with a discussion each, one discussion for both, and two pages of the plan. */
const PAGES = [
  page("slow", "discover", "problem-brief"),
  page("loud", "discover", "problem-brief"),
  page("about-slow", "discuss", "note", ["slow"]),
  page("about-loud", "discuss", "note", ["loud"]),
  page("both", "discuss", "note", ["slow", "loud"]),
  page("the-plan", "plan", "executable-plan"),
  page("notes", "plan", "note", ["the-plan"]),
];

interface Input {
  readonly pages?: readonly Page[];
  /** The problems with a decision. They need no model. */
  readonly decided?: readonly string[];
  readonly steps?: readonly object[];
  /** More fields of the plan. */
  readonly plan?: object;
  readonly questions?: readonly object[];
  readonly measures?: readonly object[];
  readonly drifted?: readonly string[];
  /** What an iteration keeps. */
  readonly artifacts?: object;
}

function contextOf({
  pages = PAGES,
  decided = ["slow", "loud"],
  steps = [],
  plan = {},
  questions = [],
  measures = [],
  drifted = [],
  artifacts,
}: Input): AlignmentEvalContext {
  const list = (items: readonly object[]) =>
    items.map((data) => ({ id: (data as { id: string }).id, data }));
  return {
    pages,
    drift: {
      nodes: drifted.map((slug) => ({ id: `page:${slug}`, drifted: true })),
    },
    records: {
      decisions: list(
        decided.map((slug) => ({
          ...{ id: `d-${slug}`, status: "accepted", problems: [slug] },
        })),
      ),
      chains: list(
        decided.map((slug) => ({
          ...{ id: `chain-${slug}`, problem: slug, needsModel: false },
        })),
      ),
      plan: list([{ id: "default", steps, ...plan }]),
      questions: list(questions),
      measures: list(measures),
    },
    iterations: artifacts ? [{ pagesByPhase: {}, artifacts }] : [],
  } as unknown as AlignmentEvalContext;
}

const step = (id: string, carriesOut: readonly string[], status = "done") => ({
  ...{ id, title: `Step ${id}`, carriesOut, status },
});

describe("the state of a page", () => {
  const states = (input: Input) => evaluatePageStates(contextOf(input));

  test("follows its chain, or the slower one if it is in two", () => {
    expect(states({})).toMatchObject({
      slow: "open",
      "about-slow": "open",
      both: "open",
    });
    const steps = [step("a", ["slow"]), step("b", ["loud"], "pending")];
    expect(states({ steps })).toMatchObject({
      slow: "settled",
      "about-slow": "settled",
      loud: "aligned",
      "about-loud": "aligned",
      both: "aligned",
    });
    const shown = "[[hyperagentic:question:q]]";
    const pages = PAGES.map((p) =>
      p.slug === "about-loud" ? { ...p, body: shown } : p,
    );
    const questions = [{ id: "q", phase: "discuss", status: "open" }];
    expect(states({ steps, pages, questions })).toMatchObject({
      slow: "settled",
      loud: "open",
      both: "open",
    });
  });

  test("without a chain, follows the steps that name it, and their review", () => {
    const notes = (...steps: object[]) => states({ steps }).notes;
    const done = step("n", ["notes"]);
    expect(notes(step("a", ["slow"]))).toBe("open");
    expect(notes(step("n", ["notes"], "pending"))).toBe("aligned");
    expect(notes(done)).toBe("settled");
    const review = {
      ...{ id: "r", title: "R", role: "hyperagentic.reviewer" },
      dependsOn: ["n"],
    };
    expect(notes(done, review)).toBe("aligned");
  });

  test("is open if it is drifted or empty, also if its work is done", () => {
    const steps = [step("n", ["notes"])];
    expect(states({ steps, drifted: ["notes"] }).notes).toBe("open");
    const pages = [page("notes", "plan", "note", [], " ")];
    expect(states({ steps, pages }).notes).toBe("open");
  });
});

describe("the state of the page of the plan", () => {
  const stateOf = (input: Input) =>
    evaluatePageStates(contextOf(input))["the-plan"];

  test("follows all steps, and waits for its own measures", () => {
    expect(stateOf({})).toBe("open");
    expect(stateOf({ steps: [step("a", ["slow"], "pending")] })).toBe(
      "aligned",
    );
    const input = {
      steps: [step("a", ["slow"])],
      plan: { measures: [{ id: "speed", name: "Speed" }] },
    };
    const measured = (id: string, observed: string) =>
      stateOf({
        ...input,
        measures: [{ id, name: id, target: "", observed, status: "met" }],
      });
    expect(measured("from-an-older-plan", "Yes")).toBe("aligned");
    expect(measured("speed", "")).toBe("aligned");
    expect(measured("speed", "Yes")).toBe("settled");
    // The chains do not wait for it.
    expect(evaluatePageStates(contextOf(input)).slow).toBe("settled");
  });

  test("does not count the steps of the last plan", () => {
    const old = step("a", ["slow"]);
    const withArchived = (more: object, artifacts?: object) =>
      stateOf({
        plan: { archivedSteps: [{ ...old, ...more }] },
        ...(artifacts ? { artifacts } : {}),
      });
    expect(withArchived({})).toBe("settled");
    // A page left before the page of this plan, and took its step with it.
    const listed = { pageSteps: { slow: ["a"] } };
    expect(withArchived({ inIteration: true }, listed)).toBe("settled");
    // Older versions did not list the step.
    expect(withArchived({ inIteration: true })).toBe("open");
    expect(withArchived({ planInIteration: true })).toBe("open");
    // A review opened this step again after it was archived.
    const again = { ...old, status: "pending", inIteration: true };
    expect(stateOf({ steps: [again] })).toBe("aligned");
  });
});

test("each problem is a group with its pages, steps, state, and first gap", () => {
  const groups = (input: Input) => {
    const { label, groups } = groupByProblem(contextOf(input));
    expect(label).toBe("By problem");
    return Object.fromEntries(groups.map((g) => [g.id, g]));
  };
  expect(groups({ decided: ["slow"] })).toMatchObject({
    slow: { state: "open", gap: "No steps in the plan yet", links: [] },
    loud: { state: "open", gap: "No accepted decision yet" },
  });

  const pages = PAGES.filter((p) => p.phase !== "plan");
  const steps = [step("a", ["slow"]), step("b", ["both"], "pending")];
  const { slow, loud } = groups({ pages, steps });
  expect(slow).toEqual({
    id: "slow",
    pages: ["slow", "about-slow", "both"],
    state: "aligned",
    gap: "1 of 2 steps done",
    links: [
      { id: "a", title: "Step a", done: true },
      { id: "b", title: "Step b", done: false },
    ],
  });
  expect(loud?.pages).toContain("both");

  const finished = groups({ steps: [step("a", ["slow"])] }).slow;
  expect(finished?.state).toBe("settled");
  expect(finished).not.toHaveProperty("gap");
  expect(finished?.links).toMatchObject([
    { page: "the-plan", anchor: "plan-step-a" },
  ]);
});

test("a page is without work if it is in no chain and no step names it", () => {
  const pages = [...PAGES, page("log", "discuss", "decision-log")];
  const without = (...steps: object[]) =>
    pagesWithoutWork(contextOf({ pages, steps }));
  expect(without(step("a", ["slow"]))).toEqual(["the-plan", "notes", "log"]);
  // The page of a plan with open steps is still needed.
  expect(without(step("a", ["slow"], "pending"))).toEqual(["notes", "log"]);
  const named = step("n", ["notes"], "pending");
  expect(without(named)).toEqual(["log"]);
  expect(without(step("n", ["notes"]))).toEqual(["the-plan", "log"]);
  // A review opened a step again that an iteration has.
  expect(without({ ...named, inIteration: true })).toEqual(["log"]);
});
