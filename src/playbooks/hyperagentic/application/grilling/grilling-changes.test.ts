import { describe, expect, test } from "bun:test";
import {
  changesOf,
  type Grilling,
  type GrillingRound,
} from "../../model/grilling/index.ts";
import { PLAN } from "../../model/plans/index.ts";
import { roundChanges, startingRound } from "./grilling-changes.ts";

type Workspace = Parameters<typeof roundChanges>[1];

const step = (id: string, more: object = {}) => ({
  ...{ id, title: `Step ${id}`, description: `About ${id}` },
  ...more,
});
/** A page with this text, and a plan with these steps. */
const plan = (
  steps: readonly (string | object)[],
  {
    body = "Text",
    ...more
  }: { readonly body?: string; readonly checks?: readonly object[] } = {},
) =>
  ({
    pages: [{ slug: "login", body }],
    records: {
      plan: [
        {
          id: "default",
          data: {
            title: "P",
            steps: steps.map((s) => (typeof s === "string" ? step(s) : s)),
            ...more,
          },
        },
      ],
    },
  }) as unknown as Workspace;
const page = (body: string) =>
  ({ pages: [{ slug: "login", body }], records: {} }) as unknown as Workspace;

const grillingOf = (dependsOn: readonly string[]) =>
  ({ page: "login", dependsOn, rounds: [] }) as unknown as Grilling;
const PLAN_GRILLING = grillingOf(["page:login", PLAN]);
const PAGE_GRILLING = grillingOf(["page:login"]);

/** Does rounds, each with what was there when it was sent and when it was saved. */
function grilled(
  grilling: Grilling,
  ...rounds: readonly (readonly [Workspace, Workspace])[]
): Grilling {
  const done = [...grilling.rounds];
  for (const [sent, saved] of rounds) {
    const started = startingRound({ ...grilling, rounds: done }, sent);
    const changes = roundChanges(started, saved);
    done.push({ ...(changes ? { changes } : {}) } as GrillingRound);
  }
  return { ...grilling, rounds: done };
}

const NOTHING = {
  ...{ changed: [], added: [], removed: [], moved: [] },
  ...{ plan: false, text: false },
};

describe("the rounds of a plan", () => {
  const start = plan(["a", "b", "c", "d"]);

  test("change, rename, add, and remove steps, and can take it back", () => {
    const renamed = step("b", { title: "Renamed" });
    const first = plan([
      step("a", { description: "Better" }),
      ...[renamed, "d", "e"],
    ]);
    const one = grilled(PLAN_GRILLING, [start, first]);
    const removed = [{ id: "c", title: "Step c" }];
    expect(changesOf(one)).toEqual({
      ...{ ...NOTHING, removed },
      ...{ changed: ["a", "b"], added: ["e"] },
    });
    // No old text, and no old title of a step that is still there.
    const saved = JSON.stringify(one);
    expect(saved).not.toContain("About");
    expect(saved).not.toContain("Step b");

    const second = plan(["a", renamed, "d"]);
    const both = grilled(PLAN_GRILLING, [start, first], [first, second]);
    expect(changesOf(both)).toEqual({ ...NOTHING, removed, changed: ["b"] });
  });

  test("do not change what execution writes", () => {
    const done = step("a", { status: "done", note: "Built" });
    expect(
      changesOf(grilled(PLAN_GRILLING, [plan(["a"]), plan([done])])),
    ).toEqual(NOTHING);
  });

  test("change its checks and the text of its page", () => {
    const checks = [{ id: "tests", command: "bun test" }];
    const checked = plan(["a"], { checks });
    const first = [plan(["a"]), checked] as const;
    expect(changesOf(grilled(PLAN_GRILLING, first))).toEqual({
      ...NOTHING,
      plan: true,
    });
    const better = plan(["a"], { checks, body: "Better text" });
    expect(changesOf(grilled(PLAN_GRILLING, first, [checked, better]))).toEqual(
      { ...NOTHING, plan: true, text: true },
    );
  });

  test("move steps, but not by adding one, and a move back cancels", () => {
    const added = plan(["x", "a", "b", "c", "d"]);
    const moved = plan(["x", "a", "c", "b", "d"]);
    const first = [start, added] as const;
    const second = [added, moved] as const;
    expect(changesOf(grilled(PLAN_GRILLING, first))).toEqual({
      ...NOTHING,
      added: ["x"],
    });
    expect(changesOf(grilled(PLAN_GRILLING, first, second))).toEqual({
      ...{ ...NOTHING, added: ["x"] },
      moved: ["b", "c"],
    });
    expect(
      changesOf(grilled(PLAN_GRILLING, first, second, [moved, added])),
    ).toEqual({ ...NOTHING, added: ["x"] });
  });
});

test("sections are told apart by their headings, also two with the same one", () => {
  const text = (intro: string, second: string, code = "# no heading") =>
    page(
      `${intro}\n\n## Example\n\nOne\n\n\`\`\`\n${code}\n\`\`\`\n\n## Example\n\n${second}`,
    );
  const two = grilled(PAGE_GRILLING, [
    text("Intro", "Two"),
    text("New intro", "Rewritten"),
  ]);
  expect(changesOf(two)).toEqual({
    ...NOTHING,
    changed: ["", "Example\n2"],
  });
  expect(JSON.stringify(two)).not.toContain("Rewritten");

  const inCode = grilled(PAGE_GRILLING, [
    text("Intro", "Two"),
    text("Intro", "Two", "# still no heading"),
  ]);
  expect(changesOf(inCode)).toEqual({ ...NOTHING, changed: ["Example"] });

  const none = grilled(PAGE_GRILLING, [
    page("No headings"),
    page("Still no headings"),
  ]);
  expect(changesOf(none)).toEqual({ ...NOTHING, changed: [""] });
});

test("a round that is sent again keeps the state of the first time", () => {
  const sent = startingRound(PAGE_GRILLING, page("First"));
  expect(startingRound(sent, page("Half done"))).toBe(sent);
});

test("nobody knows what changed if a round has no state to compare with", () => {
  const now = page("Text");
  expect(roundChanges(PAGE_GRILLING, now)).toBeUndefined();
  const older = { ...PAGE_GRILLING, rounds: [{} as GrillingRound] };
  expect(changesOf(grilled(older, [now, now]))).toBeUndefined();
});
