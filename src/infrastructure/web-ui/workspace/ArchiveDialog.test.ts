import { expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type {
  IterationCandidates,
  Page,
  PageGroup,
  Playbook,
} from "../../../model/index.ts";
import { ArchiveDialog } from "./ArchiveDialog.tsx";

const playbook = {
  phases: [{ id: "first", label: "First" }],
} as unknown as Playbook;

const show = (candidates: Partial<IterationCandidates>, more: object = {}) =>
  renderToStaticMarkup(
    createElement(ArchiveDialog, {
      candidates: {
        pages: ["a", "both", "b", "idea"].map(
          (slug) =>
            ({
              ...{ slug, phase: "first", pageType: "note" },
              title: `Page ${slug}`,
            }) as Page,
        ),
        pageStates: { a: "settled", both: "aligned", b: "aligned" },
        ...{ templates: [], pageGrouping: null, addablePages: [] },
        ...candidates,
      },
      ...{ playbook, mayGiveReason: true },
      onCancel: () => {},
      onConfirm: async () => {},
      ...more,
    }),
  ).replaceAll("<!-- -->", "");

const groups: readonly PageGroup[] = [
  { id: "a", pages: ["a", "both"], state: "settled", links: [] },
  {
    ...{ id: "b", pages: ["b", "both"], state: "aligned", links: [] },
    missing: ["No plan yet"],
  },
];
const grouped = {
  pageGrouping: { label: "By customer", groups },
  addablePages: ["idea"],
};

test("selects what is settled, says which page stays, and what is missing elsewhere", () => {
  const html = show(grouped);
  expect(html).toContain("By customer");
  expect(html).toContain("stays for &quot;Page b&quot;");
  expect(html).toContain("Missing: No plan yet");
  expect(html).toContain("Other pages (1)");
  // One page moves, the iteration gets a copy of the other, and nothing else is selected.
  expect(html).toContain("Archive 2 pages");
  expect(html).not.toContain("Why do you archive it anyway?");
});

test("asks why somebody archives a group that is not ready", () => {
  const html = show(grouped, { pages: ["b"] });
  expect(html.split("Why do you archive it anyway?")).toHaveLength(2);
  expect(html).toContain('required=""');
});

test("somebody who may not decide cannot select what needs a reason", () => {
  const html = show(grouped, { pages: ["b"], mayGiveReason: false });
  expect(html).not.toContain("Why do you archive it anyway?");
  expect(html).toContain("Only somebody with the permission to decide");
  expect(html).toContain("Archive 0 pages");
});

test("without groups, it selects only the settled pages", () => {
  const html = show({ pageStates: { a: "settled", both: "settled" } });
  expect(html).toContain("Archive 2 pages");
  expect(html).toContain("Other pages (2)");
  expect(html).not.toContain("belong together");
});
