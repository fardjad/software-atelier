import { expect, test } from "bun:test";
import { buildSearchRecords, type Page } from "../../../model/index.ts";
import { parseMarkdownSections } from "../workspace/page-sections.ts";
import { splitIntoBlocks } from "./markdown-blocks.ts";

const diagram = (arrow: string) =>
  `\`\`\`mermaid\nflowchart LR\n${arrow}\n\`\`\``;
const keysOf = (text: string) => splitIntoBlocks(text).map(({ key }) => key);

test("a block is the same one after others came, and a diagram also after it changed", () => {
  const before = keysOf(`Same.\n\n- a\n- b\n\nSame.\n\n${diagram("A-->B")}`);
  const after = keysOf(
    `New.\n\nSame.\n\n- a\n- b\n\nSame.\n\n${diagram("A-->C")}`,
  );
  expect(after.slice(1)).toEqual(before);
  expect(new Set(after).size).toBe(after.length);
});

test("a text with footnotes or named links stays whole, because its parts need each other", () => {
  for (const text of ["A [link][x].\n\n[x]: /docs", "A[^1].\n\n[^1]: Note."]) {
    expect(splitIntoBlocks(text)).toMatchObject([{ content: text }]);
  }
});

const TEXT =
  "Intro\n\n# What we `measured` (2027)\n\n## Über uns\n\n### Example\n\n#### Small\n\n```sh\n# no heading\n```\n\n### Example\n\nEnd";

test("a heading has the same link on a page, in the documentation, and in the search", () => {
  const anchors = ["what-we-measured-2027", "über-uns", "example", "example-1"];
  const page = { slug: "p", title: "P", summary: "", body: TEXT } as Page;
  expect(splitIntoBlocks(TEXT).flatMap((b) => b.anchors)).toEqual(anchors);
  const sections = parseMarkdownSections(page).filter((s) => s.heading);
  expect(sections.map((s) => s.key)).toEqual(anchors);
  const found = buildSearchRecords({
    initiative: { initiativeId: "i", pages: [page], comments: [] },
  });
  expect(new Set(found.map((r) => r.anchorId))).toEqual(
    new Set([undefined, ...anchors]),
  );
});
