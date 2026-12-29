import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Window } from "happy-dom";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { FilesystemRepository } from "../src/infrastructure/adapters/persistence/filesystem-repository.ts";
import { markQuote } from "../src/infrastructure/web-ui/signals/comment-places.ts";
import type { CommentTarget } from "../src/model/index.ts";
import { findQuote } from "../src/model/index.ts";
import { EMBEDDED_PLAYBOOK_BUNDLES } from "../src/playbooks/index.ts";
import { createTestUseCases, type UseCases } from "./support/atelier.ts";

let dir: string;
let useCases: UseCases;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "atelier-comments-"));
  useCases = createTestUseCases(
    new FilesystemRepository(dir, EMBEDDED_PLAYBOOK_BUNDLES),
    new InMemoryEventBus(),
  );
  await useCases.manageInitiatives.createInitiative({ title: "Login" });
});

afterAll(() => rm(dir, { recursive: true, force: true }));

const at = (text: string, range: ReturnType<typeof findQuote>) =>
  range && text.slice(range.start, range.end);

const comment = (
  target: CommentTarget,
  body = "Why?",
  selfDev = false,
  status: "queued" | "resolved" = "queued",
) =>
  useCases.comments.addComment({
    phase: "discuss",
    target,
    body,
    status,
    context: {
      phase: "discuss",
      selfDev,
      viewport: { width: 1200, height: 800 },
    },
  });

const orphans = async () =>
  (await useCases.validate.validateInitiative()).issues
    .filter((i) => i.code === "comment-orphaned-target")
    .map((i) => i.artifactId);

test("a quote is found across line breaks", () => {
  const text = "Agents ask\n  the user first.";
  expect(at(text, findQuote(text, { quote: "ask the user" }))).toBe(
    "ask\n  the user",
  );
});

test("the text around a quote decides which of two places it means", () => {
  const text = "The page is open. The task is open. The end.";
  const found = findQuote(text, {
    quote: "is open",
    prefix: "The task",
    suffix: ". The end.",
  });
  expect(found?.start).toBe(text.lastIndexOf("is open"));
});

test("a rewritten quote is found by the text around it", () => {
  const text = "A claim ends after 45 minutes, unless the agent renews it.";
  const around = {
    quote: "after thirty minutes",
    prefix: "A claim ends",
    suffix: ", unless the agent",
  };
  expect(at(text, findQuote(text, around))).toBe("after 45 minutes");
  expect(findQuote("Something else entirely.", around)).toBeNull();
});

test("a quote is marked in all elements that it goes through", () => {
  const window = new Window();
  const page = window.document.createElement("article");
  page.innerHTML =
    "<p>Run <code>atelier drift</code> now.</p><button>Run</button>";
  const mark = (quote: string) =>
    markQuote(
      page as unknown as Element,
      { quote },
      () => window.document.createElement("mark") as unknown as HTMLElement,
    );

  expect(mark("Run atelier drift now")).toBe(true);
  expect(page.innerHTML).toBe(
    "<p><mark>Run </mark><code><mark>atelier drift</mark></code><mark> now</mark>.</p><button>Run</button>",
  );
  expect(mark("Run atelier outline")).toBe(false);
});

test("validation reports open comments on deleted records and pages", async () => {
  await useCases.saveRecord.upsertRecord(
    "questions",
    { title: "Which login?", phase: "discuss", kind: "free-text", options: [] },
    "q-login",
  );
  const artifactId = "record:questions:q-login";
  const text = (over: Partial<CommentTarget>): CommentTarget => ({
    kind: "text-selection",
    id: "sel-1",
    textSelection: { quote: "Which" },
    ...over,
  });
  const onRecord = await comment(text({ artifactId }));
  await comment(text({ artifactId }), "Done", false, "resolved");
  await comment(text({}));
  expect(await orphans()).toEqual([]);

  await useCases.saveRecord.deleteRecord("questions", "q-login");
  const onPage = await comment(
    text({ textSelection: { quote: "Which", pageSlug: "gone" } }),
  );
  const onSection = await comment({ kind: "section", id: "gone#Goal" });
  expect((await orphans()).sort()).toEqual(
    [onRecord, onPage, onSection].map((c) => `comment:${c.id}`).sort(),
  );
});

test("only a comment about a place on the screen has the size of the window", async () => {
  const sizeOf = async (kind: string, selfDev = false) =>
    (await comment({ kind, id: "x:y" }, "Hm", selfDev)).context?.viewport;

  expect(await sizeOf("page")).toBeUndefined();
  expect(await sizeOf("text-selection")).toBeUndefined();
  expect(await sizeOf("screen-region")).toBeDefined();
  expect(await sizeOf("ui-element")).toBeDefined();
  expect(await sizeOf("text-selection", true)).toBeDefined();
});

test("search finds the assessment and individual measure results", async () => {
  const find = async (query: string) =>
    (await useCases.search.search(query)).hits.filter(
      (h) => h.kind === "record",
    );
  expect(await find("onboarding")).toEqual([]);
  await useCases.saveRecord.upsertRecord("assessment", {
    summary: "Onboarding takes one day less.",
  });
  await useCases.saveRecord.upsertRecord(
    "measures",
    {
      id: "m-tickets",
      name: "Support tickets",
      target: "<= 5",
      observed: "3",
      status: "met",
    },
    "m-tickets",
  );
  expect(await find("onboarding")).toMatchObject([
    { artifactSection: "assessment" },
  ]);
  expect(await find("tickets")).toMatchObject([
    { artifactSection: "measures", title: "Support tickets" },
  ]);
});
