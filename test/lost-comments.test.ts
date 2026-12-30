import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { FilesystemRepository } from "../src/infrastructure/adapters/persistence/filesystem-repository.ts";
import {
  artifactContextText,
  NO_LIMIT,
} from "../src/infrastructure/web-server/cli-text.ts";
import {
  anchorInSavedPage,
  type Comment,
  commentAnchorStatus,
  extractSavedPageText,
  findQuote,
} from "../src/model/index.ts";
import { EMBEDDED_PLAYBOOK_BUNDLES } from "../src/playbooks/index.ts";
import { createTestUseCases } from "./support/atelier.ts";

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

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

test("lost-show: validate warns (unless running), artifact get marks Unanchored, and claimed task includes lost-text note", async () => {
  const dir = await mkdtemp(join(tmpdir(), "atelier-lost-"));
  dirs.push(dir);
  const useCases = createTestUseCases(
    new FilesystemRepository(dir, EMBEDDED_PLAYBOOK_BUNDLES),
    new InMemoryEventBus(),
    { origin: "browser" },
  );
  await useCases.manageInitiatives.createInitiative({ title: "Lost Test" });
  await useCases.savePage.upsertPage({
    slug: "claims",
    phase: "discuss",
    pageType: "note",
    title: "Claims",
    summary: "How claims work",
    body: "A claim ends after **30 minutes** by default.",
  });

  const comment = await useCases.comments.addComment({
    phase: "discuss",
    target: {
      kind: "text-selection",
      id: "claims",
      textSelection: {
        pageSlug: "claims",
        quote: "A claim ends after 30 minutes",
        inSavedContent: true,
      },
    },
    body: "Change to 60 minutes",
  });
  expect(comment.target.textSelection?.savedAnchor).toBe(true);

  // Send comment to queue, then rewrite the page before an agent claims it
  await useCases.comments.sendQueuedComments("workspace");
  await useCases.savePage.upsertPage({
    slug: "claims",
    phase: "discuss",
    pageType: "note",
    title: "Claims",
    summary: "How claims work",
    body: "Timeouts are configured per role.",
  });

  // 1. Validate warns about lost text
  const beforeClaim = await useCases.validate.validateInitiative();
  expect(
    beforeClaim.issues.some(
      (i) => i.code === "comment-lost-text" && i.message.includes("claims"),
    ),
  ).toBe(true);

  // 2. artifact get shows Unanchored
  const ctx = await useCases.readContent.getContextFor("page:claims");
  const rendered = artifactContextText("page:claims", ctx, { limit: NO_LIMIT });
  expect(rendered).toContain(
    "[Unanchored: quoted text is no longer on the page]",
  );

  // 3. Claiming the task delivers the lost-text note, and while running, validate suppresses the warning
  const claimed = await useCases.claimTasks.claimNext();
  expect(claimed?.tasks[0]?.message).toContain(
    "The quoted text is no longer on the page",
  );
  const whileRunning = await useCases.validate.validateInitiative();
  expect(whileRunning.issues.some((i) => i.code === "comment-lost-text")).toBe(
    false,
  );
});
