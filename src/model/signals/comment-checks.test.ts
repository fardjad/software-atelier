import { expect, test } from "bun:test";
import { checkComments } from "./comment-checks.ts";
import type { Comment, CommentTarget } from "./comments.ts";

test("open comments on deleted records and pages are reported", () => {
  const comment = (
    id: string,
    target: Partial<CommentTarget>,
    status: Comment["status"] = "queued",
  ): Comment => ({
    id,
    phase: "first",
    author: "human",
    body: "Why?",
    status,
    createdAt: "2026-06-01T00:00:00.000Z",
    target: {
      kind: "text-selection",
      id: "sel-1",
      textSelection: { quote: "Which" },
      ...target,
    },
  });
  const onPage = (pageSlug: string) => ({
    textSelection: { quote: "Which", pageSlug },
  });
  const issues = checkComments({
    pages: [
      {
        slug: "here",
        phase: "first",
        pageType: "note",
        title: "Here",
        summary: "",
        body: "",
        order: 1,
        updatedAt: "",
      },
    ],
    records: {
      notes: [{ id: "here", collection: "notes", data: {}, updatedAt: "" }],
    },
    comments: [
      comment("no-place", {}),
      comment("record", { artifactId: "record:notes:here" }),
      comment("page", onPage("here")),
      comment("section", { kind: "section", id: "here#Goal" }),
      comment("gone-record", { artifactId: "record:notes:gone" }),
      comment("gone-page", onPage("gone")),
      comment("gone-section", { kind: "section", id: "gone#Goal" }),
      comment("resolved", { artifactId: "record:notes:gone" }, "resolved"),
    ],
  });
  expect(issues.map((i) => [i.code, i.artifactId])).toEqual(
    ["gone-record", "gone-page", "gone-section"].map((id) => [
      "comment-orphaned-target",
      `comment:${id}`,
    ]),
  );
});
