import { beforeAll, expect, test } from "bun:test";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import {
  artifactContextText,
  NO_LIMIT,
} from "../src/infrastructure/web-server/cli-text.ts";
import { createTestUseCases, type UseCases } from "./support/atelier.ts";
import { newWorkspace, repositoryOf } from "./support/workspace.ts";

let useCases: UseCases;

beforeAll(async () => {
  useCases = createTestUseCases(
    repositoryOf(newWorkspace()),
    new InMemoryEventBus(),
    { origin: "browser" },
  );
  await useCases.manageInitiatives.createInitiative({ title: "Login" });
});

test("only a comment about a place on the screen has the size of the window", async () => {
  const sizeOf = async (kind: string, selfDev = false) =>
    (
      await useCases.comments.addComment({
        phase: "discuss",
        target: { kind, id: "x:y" },
        body: "Hm",
        status: "resolved",
        context: {
          phase: "discuss",
          selfDev,
          viewport: { width: 1200, height: 800 },
        },
      })
    ).context?.viewport;

  expect(await sizeOf("page")).toBeUndefined();
  expect(await sizeOf("text-selection")).toBeUndefined();
  expect(await sizeOf("screen-region")).toBeDefined();
  expect(await sizeOf("ui-element")).toBeDefined();
  expect(await sizeOf("text-selection", true)).toBeDefined();
});

test("validation, the page, and the agent say that the text of a comment is gone", async () => {
  const savePage = (body: string) =>
    useCases.savePage.upsertPage({
      slug: "claims",
      phase: "discuss",
      pageType: "note",
      title: "Claims",
      summary: "How claims work",
      body,
    });
  const warnings = async () =>
    (await useCases.validate.validateInitiative()).issues.filter(
      (i) => i.code === "comment-lost-text",
    );
  await savePage("A claim ends after **30 minutes** by default.");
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
  await useCases.comments.sendQueuedComments("workspace");
  expect(await warnings()).toEqual([]);

  await savePage("Timeouts are configured per role.");
  expect(await warnings()).toMatchObject([
    { artifactId: `comment:${comment.id}` },
  ]);
  const context = await useCases.readContent.getContextFor("page:claims");
  expect(
    artifactContextText("page:claims", context, { limit: NO_LIMIT }),
  ).toContain("[Unanchored: quoted text is no longer on the page]");

  const claimed = await useCases.claimTasks.claimNext();
  expect(claimed?.tasks[0]?.message).toContain(
    "The quoted text is no longer on the page",
  );
  // An agent works on it, so nobody else has to look at it.
  expect(await warnings()).toEqual([]);
});
