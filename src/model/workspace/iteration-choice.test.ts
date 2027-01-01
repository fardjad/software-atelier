import { expect, test } from "bun:test";
import type { Page } from "./initiative.ts";
import {
  checkIterationChoice,
  type IterationCandidates,
  suggestIteration,
  withoutLinksTo,
} from "./iteration-choice.ts";

const page = (slug: string, more: Partial<Page> = {}): Page => ({
  ...{ slug, title: `Page ${slug}`, summary: "", body: "", updatedAt: "" },
  ...{ phase: "first", pageType: "note", order: 1 },
  ...more,
});

/** The groups `a` and `b` are settled, `c` is not. `single` is in no group, and `idea` can be added. */
const CANDIDATES: IterationCandidates = {
  pages: ["a", "about-a", "b", "about-b", "c", "single", "idea"].map((slug) =>
    page(slug),
  ),
  pageStates: {
    ...{ a: "settled", "about-a": "settled", b: "settled" },
    ...{ "about-b": "settled", c: "aligned", single: "settled", idea: "open" },
  },
  templates: [],
  pageGrouping: {
    label: "By customer",
    groups: [
      { id: "a", pages: ["a", "about-a"], state: "settled", links: [] },
      { id: "b", pages: ["b", "about-b"], state: "settled", links: [] },
      { id: "c", pages: ["c"], state: "aligned", gap: "Half done", links: [] },
    ],
  },
  addablePages: ["idea"],
};

test("suggests everything settled, without the whole group of a kept page", () => {
  const suggest = (choice: Parameters<typeof suggestIteration>[1]) =>
    suggestIteration(CANDIDATES, choice);
  expect(suggest({})).toEqual(["a", "about-a", "b", "about-b", "single"]);
  expect(suggest({ keep: ["about-a"] })).toEqual(["b", "about-b", "single"]);
  expect(suggest({ keep: ["single"], add: ["idea"] })).toEqual([
    ...["a", "about-a", "b", "about-b", "idea"],
  ]);
});

test("refuses to add a page that something still needs", () => {
  expect(() => suggestIteration(CANDIDATES, { add: ["c"] })).toThrow(
    '"c" cannot be added',
  );
});

test("refuses pages that are not settled or do not exist, and an empty choice", () => {
  for (const [slugs, reason] of [
    [[], "Choose at least one page"],
    [["a", "about-a", "typo"], '"typo" is not settled, or it does not exist'],
    [["c"], '"c" is not settled (Half done)'],
  ] as const) {
    expect(() => checkIterationChoice(CANDIDATES, slugs)).toThrow(reason);
  }
});

test("refuses only some pages of a group", () => {
  expect(() => checkIterationChoice(CANDIDATES, ["about-a"])).toThrow(
    'belongs to "Page a", which is not in your choice',
  );
  expect(() => checkIterationChoice(CANDIDATES, ["a"])).toThrow(
    '"about-a" also belongs to "Page a"',
  );
});

test("a page that stays loses its links to the pages that leave, and no others", () => {
  const gone = new Set(["a"]);
  const child = page("child", {
    parentSlug: "a",
    dependsOn: ["a", "page:a", "b"],
  });
  const left = withoutLinksTo(gone, child);
  expect(left.dependsOn).toEqual(["b"]);
  expect(left).not.toHaveProperty("parentSlug");
  const other = page("other", { parentSlug: "b", dependsOn: ["a"] });
  expect(withoutLinksTo(gone, other)).toMatchObject({
    parentSlug: "b",
    dependsOn: [],
  });
});
