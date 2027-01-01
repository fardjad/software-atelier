import { describe, expect, test } from "bun:test";
import type {
  RecordDeleteContext,
  RecordSaveContext,
} from "../../../../model/index.ts";
import {
  checkPlan,
  checkPlanDelete,
  withoutArchivedSteps,
} from "./needed-steps.ts";
import { type ExecutablePlan, planSchema } from "./schemas.ts";

const step = (id: string, carriesOut: readonly string[] = [], more = {}) => ({
  ...{ id, title: `Step ${id}`, carriesOut },
  ...more,
});
const done = (id: string, carriesOut: readonly string[] = [], more = {}) =>
  step(id, carriesOut, { status: "done", ...more });
const review = (id: string, dependsOn: readonly string[]) => ({
  ...{ id, title: `Review ${id}`, status: "done", dependsOn },
  role: "hyperagentic.reviewer",
});

const PAGES = [
  { slug: "slow" },
  { slug: "loud" },
] as unknown as RecordSaveContext["pages"];
const NO_ARCHIVE = { hasStep: () => false, carriedOut: () => false };

const planOf = (steps: readonly object[], more: object = {}) => {
  const input = { title: "P", steps, ...more };
  const data = planSchema.parse(input) as unknown as ExecutablePlan;
  return { input, data };
};
const recordOf = (plan: ExecutablePlan) =>
  ({ id: "default", data: plan }) as unknown as RecordDeleteContext["record"];
const idsOf = ({ steps, archivedSteps = [] }: ExecutablePlan) => ({
  steps: steps.map((s) => s.id),
  archived: archivedSteps.map((s) => s.id),
});

/** A review that names no page looks at `a` through `between`. Nothing leads to a page from `beside`. */
const REVIEWED = [
  done("a", ["slow"]),
  done("between", [], { dependsOn: ["a"] }),
  done("beside"),
  review("r", ["between", "beside"]),
  review("of-nothing", ["beside"]),
];

describe("deleting archived steps", () => {
  const prune = (steps: readonly object[], archivedSteps: readonly object[]) =>
    withoutArchivedSteps(
      planOf(steps, { archivedSteps }).data,
      PAGES,
      NO_ARCHIVE,
    );

  test("keeps a review that names no page, and what connects it with the work", () => {
    const left = prune([step("b")], REVIEWED);
    expect(idsOf(left).archived).toEqual(["a", "between", "r"]);
    expect(left.archivedSteps?.at(-1)?.dependsOn).toEqual(["between"]);
  });

  test("deletes those of an iteration, and nothing waits for them", () => {
    const left = prune(
      [step("b", ["loud"], { dependsOn: ["a", "c"] }), step("c")],
      [done("a", ["slow"], { inIteration: true })],
    );
    expect(left.archivedSteps).toEqual([]);
    expect(left.steps[0]?.dependsOn).toEqual(["c"]);
  });
});

describe("a new plan", () => {
  type Plan = ReturnType<typeof planOf>;
  const replace = (before: Plan, { input, data }: Plan) =>
    checkPlan(
      {
        ...{ input, data, pages: PAGES },
        previous: recordOf(before.data),
      } as unknown as RecordSaveContext,
      NO_ARCHIVE,
    ) as unknown as ExecutablePlan;

  test("keeps finished steps that it leaves out as archived", () => {
    const before = planOf(
      [done("a", ["slow"]), done("gone", ["no-page"]), step("open", ["slow"])],
      { archivedSteps: [done("earlier", ["slow"])] },
    );
    for (const more of [{}, { archivedSteps: [] }]) {
      expect(
        idsOf(replace(before, planOf([step("b", ["loud"])], more))),
      ).toEqual({ steps: ["b"], archived: ["earlier", "a"] });
    }
  });

  test("keeps what one of its steps waits for, also from an iteration", () => {
    const inIteration = { inIteration: true };
    const before = planOf([], {
      archivedSteps: [
        done("a", ["slow"], inIteration),
        done("unused", ["slow"], inIteration),
      ],
    });
    const next = planOf([step("b", ["loud"], { dependsOn: ["a"] })]);
    expect(replace(before, next).archivedSteps).toMatchObject([
      { id: "a", inIteration: true },
    ]);
  });

  test("cannot use the id of a finished step for other work", () => {
    const docs = { title: "Update the docs", acceptance: ["It is there"] };
    const before = planOf([done("docs", ["slow"], docs)]);
    const refused = [
      step("docs", ["slow"], { ...docs, title: "Something else" }),
      step("docs", ["slow"], { ...docs, description: "Another one" }),
      step("docs", ["slow"], { ...docs, role: "hyperagentic.engineer" }),
      step("docs", ["slow"], { ...docs, acceptance: ["Something else"] }),
      // The same text, but for another problem.
      step("docs", ["loud"], docs),
    ];
    for (const other of refused) {
      for (const next of [
        planOf([other]),
        planOf([], { archivedSteps: [other] }),
      ]) {
        expect(() => replace(before, next)).toThrow(
          "Give the new step a new id",
        );
      }
    }
    // Another page can be added.
    const more = planOf([step("docs", ["slow", "loud"], docs)]);
    expect(replace(before, more).steps).toMatchObject([
      { status: "done", carriesOut: ["slow", "loud"] },
    ]);
  });

  test("a finished step is the same work without a step that it waited for", () => {
    const before = planOf([done("b", ["slow"], { dependsOn: ["other"] })]);
    const next = planOf([done("b", ["slow"], { dependsOn: [] })]);
    expect(replace(before, next).steps).toMatchObject([
      { status: "done", dependsOn: [] },
    ]);
  });

  test("keeps the status of a finished step, unless it sends one", () => {
    const before = planOf([
      done("a", ["slow"], { inIteration: true }),
      step("b"),
    ]);
    expect(
      replace(before, planOf([step("a", ["slow"]), step("b")])).steps,
    ).toMatchObject([
      { id: "a", status: "done", inIteration: true },
      { id: "b", status: "pending" },
    ]);
    // A review opens it again.
    const opened = planOf([step("a", ["slow"], { status: "pending" })]);
    expect(replace(before, opened).steps).toMatchObject([
      { id: "a", status: "pending" },
    ]);
  });
});

test("a plan can be deleted once no page needs its steps", () => {
  const remove = (...steps: object[]) =>
    checkPlanDelete(
      {
        record: recordOf(planOf(steps).data),
        pages: PAGES,
      } as unknown as RecordDeleteContext,
      NO_ARCHIVE,
    );
  expect(() => remove(done("a", ["slow"]))).toThrow("has a finished step that");
  expect(() => remove(done("a", ["slow"]), done("b", ["loud"]))).toThrow(
    "has 2 finished steps that",
  );
  remove(
    step("open", ["slow"]),
    done("gone", ["no-page"]),
    done("moved", ["slow"], { inIteration: true }),
  );
});
