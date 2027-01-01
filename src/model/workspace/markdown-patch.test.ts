import { describe, expect, test } from "bun:test";
import { applyMarkdownPatches, extractPageHeadings } from "./markdown-patch.ts";

const PAGE = "## Alpha\n\nold\n\n### Part\n\ndetail\n\n## Beta\n\nkeep";

test("a section ends at the next heading of its level, and its text is replaced or gets more", () => {
  const patched = (change: { body: string } | { append: string }) =>
    applyMarkdownPatches(PAGE, [{ section: "Alpha", ...change }]).body;
  expect(patched({ body: "new" })).toBe("## Alpha\n\nnew\n\n## Beta\n\nkeep");
  expect(patched({ append: "more" })).toBe(
    "## Alpha\n\nold\n\n### Part\n\ndetail\nmore\n\n## Beta\n\nkeep",
  );
});

describe("a code block", () => {
  const CODE = "```sh\n# install\n\n\nrun\n```";

  test("with a line that looks like a heading ends no section", () => {
    const page = `## Alpha\n\n${CODE}\n\nrest\n\n## Beta\n\nkeep`;
    expect(
      applyMarkdownPatches(page, [{ section: "Alpha", body: "new" }]).body,
    ).toBe("## Alpha\n\nnew\n\n## Beta\n\nkeep");
    expect(() =>
      applyMarkdownPatches(page, [{ section: "install", body: "new" }]),
    ).toThrow("not found");
    expect(extractPageHeadings(page)).toEqual(["## Alpha", "## Beta"]);
  });

  test("keeps its empty lines when a section changes", () => {
    const page = `## Alpha\n\nold\n\n## Beta\n\n${CODE}`;
    const patched = (section: string, change: object) =>
      applyMarkdownPatches(page, [{ section, ...change }]).body;
    expect(patched("Alpha", { body: CODE })).toBe(
      `## Alpha\n\n${CODE}\n\n## Beta\n\n${CODE}`,
    );
    expect(patched("Beta", { append: "more" })).toBe(`${page}\nmore`);
  });
});

test("a section can become empty, and an empty one can get text", () => {
  const empty = applyMarkdownPatches(PAGE, [{ section: "Alpha", body: "" }]);
  expect(empty.body).toBe("## Alpha\n\n## Beta\n\nkeep");
  expect(
    applyMarkdownPatches(empty.body, [{ section: "Alpha", append: "text" }])
      .body,
  ).toBe("## Alpha\n\ntext\n\n## Beta\n\nkeep");
});
