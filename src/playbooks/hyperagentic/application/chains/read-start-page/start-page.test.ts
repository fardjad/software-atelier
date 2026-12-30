import { expect, test } from "bun:test";
import type { InitiativeSnapshot as ClientSnapshot } from "../../../../../application/index.ts";
import { pagesByPhase, planInProgress, whatWaits } from "./read-start-page.ts";

function snapshotWith(
  records: Record<string, readonly Record<string, unknown>[]>,
): ClientSnapshot {
  return {
    initiative: { enabledPhases: ["plan", "discover"] },
    playbook: {
      phases: [
        { id: "plan", order: 2 },
        { id: "model", order: 1 },
        { id: "discover", order: 0 },
      ],
    },
    pages: [
      {
        slug: "steps",
        phase: "plan",
        pageType: "executable-plan",
        order: 1,
        body: "",
      },
      { slug: "late", phase: "discover", pageType: "note", order: 2, body: "" },
      {
        slug: "early",
        phase: "discover",
        pageType: "note",
        order: 1,
        body: "[[hyperagentic:question:q-3]]",
      },
    ],
    iterations: [],
    records: Object.fromEntries(
      Object.entries(records).map(([name, list]) => [
        name,
        list.map((data) => ({ id: data.id ?? "default", data })),
      ]),
    ),
  } as unknown as ClientSnapshot;
}

test("the start page lists what only the user can do", () => {
  const snapshot = snapshotWith({
    questions: [
      { id: "q-1", title: "Which one", status: "open" },
      { id: "q-2", title: "Old", status: "answered" },
      { id: "q-3", title: "On a page", status: "open" },
    ],
    decisions: [
      { id: "d-1", title: "New rule", status: "proposed" },
      { id: "d-2", title: "No approval", status: "accepted" },
    ],
    plan: [
      {
        title: "Plan",
        steps: [
          { id: "a", title: "Works", status: "done" },
          { id: "b", title: "Broke", status: "blocked" },
        ],
      },
    ],
  });
  expect(whatWaits(snapshot).map((w) => [w.kind, w.title])).toEqual([
    ["Question", "Which one"],
    ["Question", "On a page"],
    ["Failed step", "Broke"],
    ["Decision to accept", "New rule"],
    ["Decisions", "1 without an approval that you confirmed"],
  ]);
  expect(whatWaits(snapshot).map((w) => w.path)).toEqual([
    "/views/questions#record-q-1",
    "/pages/early#record-q-3",
    "/pages/steps",
    "/views/decisions#record-d-1",
    "/views/decisions",
  ]);
  expect(whatWaits(snapshotWith({}))).toEqual([]);
});

test("a plan without unfinished steps is not in progress", () => {
  const plan = (...states: string[]) =>
    planInProgress(
      snapshotWith({
        plan: [{ title: "P", steps: states.map((status) => ({ status })) }],
      }),
    );
  expect(plan("done", "pending")).toEqual({ title: "P", done: 1, total: 2 });
  expect(plan("done", "done")).toBeNull();
  expect(plan()).toBeNull();
});

test("current pages follow the order of the enabled phases", () => {
  expect(
    pagesByPhase(snapshotWith({})).map((g) => g.pages.map((p) => p.slug)),
  ).toEqual([["early", "late"], ["steps"]]);
});
