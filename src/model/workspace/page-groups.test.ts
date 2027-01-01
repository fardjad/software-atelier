import { expect, test } from "bun:test";
import type { AlignmentEvalContext, AlignmentPolicy } from "./alignment.ts";
import type { Page } from "./initiative.ts";
import { deriveAddablePages, derivePageGrouping } from "./page-groups.ts";

const pages = ["a", "b", "log"].map(
  (slug) =>
    ({
      slug,
      pageType: slug === "log" ? "log" : "note",
      dependsOn: [],
    }) as unknown as Page,
);
const ctx = {
  pages,
  drift: { nodes: [] },
  records: {},
  iterations: [],
  playbook: { templates: [{ id: "log", archivePolicy: "keep-living" }] },
} as unknown as AlignmentEvalContext;

test("without these functions there is no grouping, and nothing can be added", () => {
  expect(derivePageGrouping(undefined, ctx)).toBeNull();
  expect(derivePageGrouping({}, ctx)).toBeNull();
  expect(deriveAddablePages({}, ctx, {})).toEqual([]);
});

test("leaves out pages that are missing, are settled, or always stay", () => {
  const group = { id: "a", pages: ["a", "gone"], state: "open", links: [] };
  const policy = {
    groupPages: () => ({ label: "By customer", groups: [group] }),
    listAddablePages: () => ["a", "b", "log", "gone"],
  } as unknown as AlignmentPolicy;
  expect(derivePageGrouping(policy, ctx)?.groups[0]?.pages).toEqual(["a"]);
  expect(deriveAddablePages(policy, ctx, { b: "settled" })).toEqual(["a"]);
});
