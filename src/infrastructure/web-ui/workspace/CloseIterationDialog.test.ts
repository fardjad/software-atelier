import { expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type {
  IterationCandidates,
  Page,
  PageGroup,
  Playbook,
} from "../../../model/index.ts";
import { CloseIterationDialog } from "./CloseIterationDialog.tsx";

const playbook = {
  phases: [{ id: "first", label: "First" }],
} as unknown as Playbook;

const show = (candidates: Partial<IterationCandidates>) =>
  renderToStaticMarkup(
    createElement(CloseIterationDialog, {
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
      playbook,
      onCancel: () => {},
      onConfirm: async () => {},
    }),
  );

test("has whole groups, says which page stays, and offers pages to add", () => {
  const groups: readonly PageGroup[] = [
    { id: "a", pages: ["a", "both"], state: "settled", links: [] },
    { id: "b", pages: ["b", "both"], state: "aligned", links: [] },
  ];
  const html = show({
    pageGrouping: { label: "By customer", groups },
    addablePages: ["idea"],
  });
  expect(html).toContain("By customer");
  expect(html).toContain("Page a");
  expect(html).toContain("stays for &quot;Page b&quot;");
  expect(html).toContain("Other pages (1)");
  expect(html).toContain("Page idea");
  // One page moves, the iteration gets a copy of the other, and nothing is added yet.
  expect(html).toMatch(/Close with 2(<!-- -->| )*pages/);
});

test("without groups, it has only the settled pages", () => {
  const html = show({ pageStates: { a: "settled", both: "settled" } });
  expect(html).toContain("Page a");
  expect(html).toContain("Page both");
  expect(html).not.toContain("Page b<");
  expect(html).not.toContain("Other pages");
  expect(html).not.toContain("belong together");
});
