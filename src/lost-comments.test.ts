import { expect, test } from "bun:test";
import {
  anchorInSavedPage,
  type Comment,
  commentAnchorStatus,
  extractSavedPageText,
  findQuote,
} from "./model/index.ts";

const makePage = (
  body: string,
  title = "Claims",
  summary = "How claims work",
) => ({
  slug: "claims",
  title,
  summary,
  body,
});

const makeComment = (
  overrides: Partial<Comment["target"]["textSelection"]> = {},
  context?: Comment["context"],
): Comment => ({
  id: "cmt-1",
  phase: "discuss",
  author: "human",
  body: "Check this",
  status: "queued",
  createdAt: "2026-12-28T00:00:00.000Z",
  ...(context ? { context } : {}),
  target: {
    kind: "text-selection",
    id: "claims",
    textSelection: {
      pageSlug: "claims",
      quote: "a claim ends after 30 minutes",
      inSavedContent: true,
      savedAnchor: true,
      ...overrides,
    },
  },
});

test("finds quotes across bold, code, links, tables, lists, headings, and multi-paragraph text", () => {
  const page = makePage(`
## Rules

A claim ends after **30 minutes** when \`claimFor\` is unset.
See [the docs](https://example.com) for more.

- First item with *emphasis*
- Second item with special chars: & < > " ' (100%)

| Name | Limit |
| --- | --- |
| Default | 30 minutes |

\`\`\`mermaid
graph TD
  Agent --> Claim
\`\`\`
`);
  const text = extractSavedPageText(page);
  expect(findQuote(text, { quote: "Claims" })).not.toBeNull();
  expect(findQuote(text, { quote: "How claims work" })).not.toBeNull();
  expect(
    findQuote(text, {
      quote: "A claim ends after 30 minutes when claimFor is unset.",
    }),
  ).not.toBeNull();
  expect(findQuote(text, { quote: "See the docs for more." })).not.toBeNull();
  expect(
    findQuote(text, {
      quote:
        "First item with emphasis Second item with special chars: & < > \" ' (100%)",
    }),
  ).not.toBeNull();
  expect(findQuote(text, { quote: "Default 30 minutes" })).not.toBeNull();
  // Mermaid source code is excluded
  expect(findQuote(text, { quote: "Agent --> Claim" })).toBeNull();
});

test("formatting-only changes keep the quote; rewriting the paragraph marks it lost", () => {
  const original = makePage("A claim ends after **30 minutes** by default.");
  const reformatted = makePage("A claim ends after *30 minutes* by default.");
  const rewritten = makePage("Claims expire once the timeout elapses.");

  const cmt = makeComment({ quote: "A claim ends after 30 minutes" });
  expect(commentAnchorStatus(cmt, new Map([["claims", original]]))).toBe(
    "present",
  );
  expect(commentAnchorStatus(cmt, new Map([["claims", reformatted]]))).toBe(
    "present",
  );
  expect(commentAnchorStatus(cmt, new Map([["claims", rewritten]]))).toBe(
    "lost",
  );
});

test("disambiguates repeated quotes with prefix/suffix and never marks non-saved-content quotes as lost", () => {
  const page = makePage("Alpha Agent one. Beta Agent two.");
  // Ambiguous without neighbors -> not anchored
  expect(
    anchorInSavedPage(page, {
      pageSlug: "claims",
      quote: "Agent",
      inSavedContent: true,
    }),
  ).toBe(false);
  // Disambiguated with prefix -> anchored
  expect(
    anchorInSavedPage(page, {
      pageSlug: "claims",
      quote: "Agent",
      prefix: "Beta ",
      inSavedContent: true,
    }),
  ).toBe(true);
  // Not wholly in saved content (e.g. from a diagram or embedded card) -> never anchored
  expect(
    anchorInSavedPage(page, {
      pageSlug: "claims",
      quote: "Alpha Agent one.",
      inSavedContent: false,
    }),
  ).toBe(false);

  // Legacy comment without savedAnchor stays unknown even if text is gone
  const legacy: Comment = {
    ...makeComment(),
    target: {
      kind: "text-selection",
      id: "claims",
      textSelection: {
        pageSlug: "claims",
        quote: "a claim ends after 30 minutes",
      },
    },
  };
  expect(
    commentAnchorStatus(legacy, new Map([["claims", makePage("Unrelated")]])),
  ).toBe("unknown");

  // Self-Dev comment stays unknown
  const selfDev = makeComment({}, { phase: "discuss", selfDev: true });
  expect(
    commentAnchorStatus(selfDev, new Map([["claims", makePage("Unrelated")]])),
  ).toBe("unknown");
});

test("quotes longer than 400 characters are found when clipped", () => {
  const longText = "word ".repeat(120).trim();
  const page = makePage(`Intro. ${longText} Outro.`);
  const clipped = longText.slice(0, 400);
  expect(
    anchorInSavedPage(page, {
      pageSlug: "claims",
      quote: clipped,
      prefix: "Intro. ",
      inSavedContent: true,
    }),
  ).toBe(true);
});
