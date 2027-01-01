import { describe, expect, test } from "bun:test";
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

/**
 * The groups `a` and `b` are settled, `c` is not. `single` and `idea` are in no group, and no work is
 * left for them, as opposed to `busy`.
 */
const CANDIDATES: IterationCandidates = {
  pages: [
    ...["a", "about-a", "b", "about-b", "c", "single", "idea", "busy"],
  ].map((slug) => page(slug)),
  pageStates: {
    ...{ a: "settled", "about-a": "settled", b: "settled" },
    ...{
      "about-b": "settled",
      c: "aligned",
      single: "settled",
      idea: "open",
      busy: "aligned",
    },
  },
  templates: [],
  pageGrouping: {
    label: "By customer",
    groups: [
      { id: "a", pages: ["a", "about-a"], state: "settled", links: [] },
      { id: "b", pages: ["b", "about-b"], state: "settled", links: [] },
      {
        id: "c",
        pages: ["c"],
        state: "aligned",
        missing: ["Half done"],
        links: [],
      },
    ],
  },
  addablePages: ["idea"],
};

test("suggests everything settled, without the whole group of a kept page", () => {
  const suggest = (...keep: string[]) => suggestIteration(CANDIDATES, keep);
  expect(suggest()).toEqual(["a", "about-a", "b", "about-b", "single"]);
  expect(suggest("about-a")).toEqual(["b", "about-b", "single"]);
  expect(() => suggest("c")).toThrow('"c" is not one of the settled pages');
});

describe("a choice of pages", () => {
  const choose = (...slugs: string[]) => {
    const { pages, copies, unready } = checkIterationChoice(CANDIDATES, slugs);
    const named = (list: readonly Page[]) => list.map((p) => p.slug);
    return { pages: named(pages), copies: named(copies), unready };
  };

  test("brings the whole group of each page", () => {
    expect(choose("about-a", "idea")).toEqual({
      ...{ pages: ["a", "about-a", "idea"], copies: [], unready: [] },
    });
  });

  test("brings all groups of a shared page, or only the named ones", () => {
    const groups = CANDIDATES.pageGrouping?.groups ?? [];
    const candidates: IterationCandidates = {
      ...CANDIDATES,
      pageGrouping: {
        label: "",
        groups: groups.map((g) => ({ ...g, pages: [...g.pages, "idea"] })),
      },
    };
    const pagesFor = (...slugs: string[]) => {
      const { pages, copies } = checkIterationChoice(candidates, slugs);
      return [pages, copies].map((list) => list.map((p) => p.slug));
    };
    expect(pagesFor("idea")[0]).toEqual([
      ...["a", "about-a", "b", "about-b", "c", "idea"],
    ]);
    expect(pagesFor("a", "idea")).toEqual([["a", "about-a"], ["idea"]]);
  });

  test("says what is missing in each group and page that is not ready", () => {
    expect(choose("a", "c", "busy").unready).toEqual([
      { page: "c", title: "Page c", missing: ["Half done"] },
      {
        ...{ page: "busy", title: "Page busy" },
        missing: ["The work for this page is not done"],
      },
    ]);
  });

  test("is refused if it is empty, or if a page does not exist or always stays", () => {
    expect(() => choose()).toThrow("Choose at least one page");
    expect(() => choose("a", "typo")).toThrow('"typo" does not exist');
    const templates = [
      { id: "note", archivePolicy: "keep-living" },
    ] as unknown as IterationCandidates["templates"];
    expect(() =>
      checkIterationChoice({ ...CANDIDATES, templates }, ["a"]),
    ).toThrow('"a" always stays in its phase');
  });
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
