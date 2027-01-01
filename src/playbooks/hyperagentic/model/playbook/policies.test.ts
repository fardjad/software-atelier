import { expect, test } from "bun:test";
import {
  type CollectionRecordsMap,
  type DependencyEvaluationInput,
  emptyDependencyBaseline,
  evaluateDependencyDrift,
  type Page,
  recordArtifactBaseline,
  recordSavedArtifacts,
} from "../../../../model/index.ts";
import { HYPERAGENTIC_COLLECTIONS } from "./collections.ts";
import {
  HYPERAGENTIC_ALIGNMENT_POLICY,
  HYPERAGENTIC_ARCHIVE_POLICY,
} from "./policies.ts";

const page = (
  slug: string,
  phase: string,
  dependsOn: readonly string[] = [],
  more: Partial<Page> = {},
): Page => ({
  ...{ slug, phase, dependsOn, title: slug, summary: "", updatedAt: "" },
  ...{ pageType: "note", order: 1, body: `About ${slug}` },
  ...more,
});
const record = (collection: string, id: string, data: object) => ({
  [collection]: [{ id, collection, data: { id, ...data }, updatedAt: "" }],
});

const PAGES = [
  page("slow", "discover", [], { pageType: "problem-brief" }),
  page("loud", "discover", [], { pageType: "problem-brief" }),
  page("about-slow", "discuss", ["slow"]),
  page("about-loud", "discuss", ["loud"]),
];

/** What is drifted after records or pages changed, if everything was aligned before. */
function driftedAfter(
  more: readonly Page[],
  before: CollectionRecordsMap,
  after: CollectionRecordsMap,
  savedIds: readonly string[] = [],
  change: (page: Page) => Page = (p) => p,
): readonly string[] {
  const input = (
    records: CollectionRecordsMap,
    pages = [...PAGES, ...more],
  ): DependencyEvaluationInput => ({
    pages,
    records,
    collections: HYPERAGENTIC_COLLECTIONS,
    alignmentPolicy: HYPERAGENTIC_ALIGNMENT_POLICY,
  });
  const aligned = recordArtifactBaseline(
    input(before),
    emptyDependencyBaseline(),
    [],
    "",
  );
  const next = input(after, [...PAGES, ...more].map(change));
  const saved = recordSavedArtifacts(
    input(before),
    next,
    aligned,
    savedIds,
    "",
  );
  return evaluateDependencyDrift(next, saved)
    .nodes.filter((n) => n.drifted)
    .map((n) => n.id)
    .sort();
}

test("a one-way door marks the models of its problems, and the plan", () => {
  const pages = [
    page("both", "discuss", ["slow", "loud"]),
    page("slow-model", "model", ["about-slow"]),
    page("loud-model", "model", ["about-loud"]),
    page("shared-model", "model", ["both"]),
    page("shared-loud", "model", ["both", "loud"]),
    page("the-plan", "plan", ["slow-model"], { pageType: "executable-plan" }),
  ];
  const door = { title: "Leave it", reversalCost: "one-way" };
  const after = (data: object) =>
    driftedAfter(pages, {}, record("decisions", "dec-one", data));
  expect(after({ ...door, problems: ["slow"] })).toEqual([
    "page:shared-model",
    "page:slow-model",
    "page:the-plan",
  ]);
  expect(after(door)).toEqual([
    "page:loud-model",
    "page:shared-loud",
    "page:shared-model",
    "page:slow-model",
    "page:the-plan",
  ]);
  expect(after({ ...door, reversalCost: "cheap" })).toEqual([]);
});

test("saying whether a problem needs a model marks nothing", () => {
  // The link to the problem is in the text, so its slug alone would name the record too.
  const list = page("list", "discuss", ["slow"], { body: "[It](page:slow)" });
  const chain = (needsModel: boolean) =>
    record("chains", "chain-slow", { problem: "slow", needsModel });
  expect(driftedAfter([list], {}, chain(true))).toEqual([]);
  expect(driftedAfter([list], chain(true), chain(false))).toEqual([]);
});

test("an impact page drifts if a goal changes, and not if a result or a measure is added", () => {
  const pages = [
    page("impact-of-slow", "impact", ["slow"]),
    page("the-plan", "plan", [], { pageType: "executable-plan" }),
  ];
  const measure = (value: number, results: readonly object[] = []) => {
    const goal = { kind: "number", compare: "at-most", value, unit: "s" };
    return record("measures", "speed", {
      ...{ page: "impact-of-slow", name: "Speed", goal },
      results: results.map((r) => ({ goal, at: "2027", evidence: "", ...r })),
    });
  };
  const saved = ["record:measures:speed"];
  expect(driftedAfter(pages, {}, measure(5), saved)).toEqual([]);
  expect(driftedAfter(pages, measure(5), measure(5, [{ value: 4 }]))).toEqual(
    [],
  );
  expect(driftedAfter(pages, measure(5), measure(3), saved)).toEqual([
    "page:impact-of-slow",
  ]);
});

test("an impact page follows the problem, and not the plan", () => {
  const before = [
    page("impact-of-slow", "impact", ["slow"]),
    page("without-links", "impact"),
    page("the-plan", "plan"),
  ];
  const changed = (slug: string) =>
    driftedAfter(before, {}, {}, [`page:${slug}`], (p) =>
      p.slug === slug ? { ...p, body: "Another text" } : p,
    );
  expect(changed("the-plan")).toEqual([]);
  expect(changed("slow")).toEqual([
    "page:about-slow",
    "page:impact-of-slow",
    "page:without-links",
  ]);
});

test("what depends on a decision or on the plan drifts if a link changes", () => {
  const pages = [
    page("on-decision", "plan", ["dec-one"]),
    page("on-plan", "plan", ["record:plan:default"]),
  ];
  const decision = (more: object) =>
    record("decisions", "dec-one", { title: "Leave it", ...more });
  expect(
    driftedAfter(pages, decision({}), decision({ problems: ["slow"] })),
  ).toEqual(["page:on-decision"]);
  const plan = (more: object) =>
    record("plan", "default", {
      title: "P",
      steps: [{ id: "a", title: "A", ...more }],
    });
  expect(driftedAfter(pages, plan({}), plan({ carriesOut: ["slow"] }))).toEqual(
    ["page:on-plan"],
  );
});

test("the search still finds what an older iteration says about its impact", () => {
  const summary = "Reconciliation now takes seconds.";
  const iteration = { artifacts: { assessment: { summary } } };
  expect(
    HYPERAGENTIC_ARCHIVE_POLICY.searchEntries?.(iteration as never),
  ).toEqual([{ id: "impact", title: "Impact", body: summary }]);
});

test("records without links keep the fingerprint from before links existed", () => {
  const contentOf = (id: string, data: object) =>
    JSON.stringify(
      HYPERAGENTIC_COLLECTIONS.find((c) => c.id === id)?.contentOf?.({
        ...data,
      }),
    );
  const decision = { title: "A", verdict: "B", rationale: "C" };
  expect(contentOf("decisions", decision)).toBe(JSON.stringify(decision));
  const step = { id: "a", title: "A", description: "", acceptance: ["x"] };
  const plan = { title: "P", steps: [step] };
  expect(contentOf("plan", plan)).toBe(JSON.stringify(plan));
});
