import { expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { SidebarViewRenderProps } from "../../../../../client.ts";
import { ChainList } from "./chain-list.tsx";

const page = (slug: string, pageType: string, dependsOn: string[] = []) => ({
  ...{ slug, pageType, dependsOn, title: slug, body: `About ${slug}` },
  phase: pageType === "note" ? "discuss" : "discover",
});

/** The problem `a` is finished, and `b` has only a discussion. */
const snapshot = {
  pages: [
    page("a", "problem-brief"),
    page("about-a", "note", ["a"]),
    page("b", "problem-brief"),
    page("about-b", "note", ["b"]),
  ],
  records: {
    decisions: [
      {
        id: "d",
        data: { id: "d", status: "accepted", problems: ["a"], noWork: true },
      },
    ],
  },
  ...{ drift: { nodes: [] }, iterations: [], templates: [], signals: [] },
};

test("only a finished chain can be archived, and only where somebody can close iterations", () => {
  const show = (more: object) =>
    renderToStaticMarkup(
      createElement(ChainList, {
        ...{ snapshot, onReload: () => {} },
        ...more,
      } as unknown as SidebarViewRenderProps),
    );
  const html = show({ onCloseIteration: () => {} });
  expect(html.split("Archive it")).toHaveLength(2);
  // A website that nobody can change has no dialog.
  expect(show({})).not.toContain("Archive it");
});
