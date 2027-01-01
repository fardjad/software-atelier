import { expect, test } from "bun:test";
import { extractSavedPageText } from "./page-text.ts";

test("the text of a page has its words, without the marks of Markdown and the source of diagrams", () => {
  const text = extractSavedPageText({
    title: "Claims",
    summary: "How claims work",
    body: `
## Rules

A claim ends after **30 minutes** when \`claimFor\` is unset.
See [the docs](https://example.com) for more.

- First item with *emphasis*
- Second item: & < > " ' (100%)

| Name | Limit |
| --- | --- |
| Default | 30 minutes |

\`\`\`mermaid
graph TD
  Agent --> Claim
\`\`\`
`,
  });
  // Comments ignore white space when they look for a quote.
  expect(text.replace(/\s+/g, " ")).toBe(
    [
      "Claims How claims work Rules",
      "A claim ends after 30 minutes when claimFor is unset.",
      "See the docs for more.",
      "First item with emphasis",
      "Second item: & < > \" ' (100%)",
      "Name Limit Default 30 minutes",
    ].join(" "),
  );
});
