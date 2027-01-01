import { expect, test } from "bun:test";
import { anchorInSavedPage, commentAnchorStatus } from "./comment-anchors.ts";
import type { Comment, TextSelectionMetadata } from "./comments.ts";

const page = (body: string) => ({
  title: "Claims",
  summary: "How claims work",
  body,
});

/** What happened to a quote of "A claim ends after 30 minutes" on a page with this text. */
const statusOn = (
  body: string,
  {
    selection = { savedAnchor: true },
    ...more
  }: Pick<Comment, "context"> & {
    selection?: Partial<TextSelectionMetadata>;
  } = {},
) =>
  commentAnchorStatus(
    {
      id: "cmt-1",
      phase: "first",
      author: "human",
      body: "Check this",
      status: "queued",
      createdAt: "2026-06-01T00:00:00.000Z",
      ...more,
      target: {
        kind: "text-selection",
        id: "claims",
        textSelection: {
          pageSlug: "claims",
          quote: "A claim ends after 30 minutes",
          ...selection,
        },
      },
    },
    new Map([["claims", page(body)]]),
  );

test("a quote is lost if its text was rewritten, and not if only its format changed", () => {
  expect(statusOn("A claim ends after **30 minutes** by default.")).toBe(
    "present",
  );
  expect(statusOn("A claim ends after *30 minutes* by default.")).toBe(
    "present",
  );
  expect(statusOn("Claims expire once the timeout elapses.")).toBe("lost");
});

test("a quote is never lost if it was not found in the saved page, or is about Atelier itself", () => {
  expect(statusOn("Unrelated", { selection: {} })).toBe("unknown");
  expect(
    statusOn("Unrelated", { context: { phase: "first", selfDev: true } }),
  ).toBe("unknown");
});

test("a new comment belongs to the saved page only if its quote means one place there", () => {
  const isAnchored = (selection: Partial<TextSelectionMetadata>) =>
    anchorInSavedPage(page("Alpha Agent one. Beta Agent two."), {
      pageSlug: "claims",
      quote: "Agent",
      inSavedContent: true,
      ...selection,
    });
  expect(isAnchored({})).toBe(false);
  expect(isAnchored({ prefix: "Beta " })).toBe(true);
  expect(isAnchored({ quote: "Alpha Agent one." })).toBe(true);
  // For example in a diagram or a card.
  expect(isAnchored({ quote: "Alpha Agent one.", inSavedContent: false })).toBe(
    false,
  );
});
