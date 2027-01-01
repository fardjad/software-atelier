import { expect, test } from "bun:test";
import type { DependencyEvaluationInput } from "./artifact-graph.ts";
import {
  emptyDependencyBaseline,
  evaluateDependencyDrift,
  recordArtifactBaseline,
} from "./drift.ts";
import type { Page } from "./initiative.ts";
import type { WorkspacePlaybook } from "./playbook.ts";

const page = (
  slug: string,
  phase: string,
  dependsOn: readonly string[] = [],
  body = `About ${slug}`,
): Page => ({
  ...{ slug, phase, dependsOn, body, title: slug, summary: "" },
  ...{ pageType: "note", order: 1, updatedAt: "" },
});
const note = (text: string) => ({
  ...{ id: "note-one", collection: "notes", updatedAt: "" },
  data: { text },
});

const playbook = {
  phases: ["first", "second", "third"].map((id, order) => ({
    ...{ id, order, label: id, shortLabel: id },
  })),
} as unknown as WorkspacePlaybook;

/** What is drifted if everything was aligned and then these pages or records replace the old ones. */
function driftedAfter(
  pages: readonly Page[],
  changed: readonly Page[],
  notes: Record<"before" | "after", DependencyEvaluationInput["records"]> = {
    before: {},
    after: {},
  },
): readonly string[] {
  const baseline = recordArtifactBaseline(
    { pages, playbook, records: notes.before ?? {} },
    emptyDependencyBaseline(),
    [],
    "",
  );
  const after = pages.map((p) => changed.find((c) => c.slug === p.slug) ?? p);
  return evaluateDependencyDrift(
    { pages: after, playbook, records: notes.after ?? {} },
    baseline,
  )
    .nodes.filter((n) => n.drifted)
    .map((n) => n.id)
    .sort();
}

const PAGES = [
  page("slow", "first"),
  page("loud", "first"),
  page("about-slow", "second", ["slow"]),
  page("about-loud", "second", ["loud"]),
];

test("a page that names no page of the phase before depends on all of them", () => {
  const pages = [
    ...PAGES,
    page("index", "second"),
    // A page of its own phase does not say what it builds on in the first one.
    page("summary", "second", ["about-slow"]),
  ];
  expect(driftedAfter(pages, [page("slow", "first", [], "Changed")])).toEqual([
    "page:about-slow",
    "page:index",
    "page:summary",
  ]);
});

test("a page that names its pages depends on a record that it mentions, but on no other page", () => {
  const links = "Unlike [loud](page:loud), [this](page:other), and note-one";
  const pages = [
    ...PAGES.filter((p) => p.slug !== "about-slow"),
    page("about-slow", "second", ["slow"], links),
    page("other", "third", ["about-loud"]),
    page("end", "third", ["about-slow"], links),
  ];
  const same = { notes: [note("One")] };
  expect(
    driftedAfter(
      pages,
      [
        page("loud", "first", [], "Changed"),
        page("other", "third", ["about-loud"], "Changed"),
      ],
      { before: same, after: same },
    ),
  ).toEqual(["page:about-loud"]);
  expect(
    driftedAfter(pages, [], { before: same, after: { notes: [note("Two")] } }),
  ).toEqual(["page:about-slow", "page:end"]);
});
