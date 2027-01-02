/** Git or an editor can give the files of a workspace the line ends of Windows. */
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { createTestUseCases } from "./support/atelier.ts";
import { testDisk } from "./support/memory-disk.ts";
import { appOfSam } from "./support/server.ts";
import { asSam } from "./support/signed-in.ts";
import {
  newWorkspace,
  repositoryOf,
  savedFile,
  savedFiles,
} from "./support/workspace.ts";

const windows = (text: string) => text.replaceAll("\n", "\r\n");

const BODY = "## Goal\n\nOne line\nand another.\n\n```sh\nrun\n```";
const PAGE = {
  slug: "brief",
  phase: "discover",
  title: "The brief",
  summary: "First\nSecond",
  dependsOn: ["page:base"],
} as const;

const open = (dir: string) =>
  asSam(dir, createTestUseCases(repositoryOf(dir), new InMemoryEventBus()));

async function workspace() {
  const dir = newWorkspace();
  const useCases = open(dir);
  await useCases.manageInitiatives.createInitiative({ title: "A" });
  await useCases.savePage.upsertPage({ ...PAGE, slug: "base", dependsOn: [] });
  await useCases.savePage.upsertPage({ ...PAGE, body: BODY });
  return { dir, useCases };
}

const pagesOf = async (dir: string) =>
  (await open(dir).readSnapshot.getSnapshot()).pages;

test("a mark that a program on Windows puts in front of a page changes nothing", async () => {
  const { dir } = await workspace();
  const before = await pagesOf(dir);
  const path = (await savedFiles(dir, "initiatives")).find((p) =>
    p.endsWith("brief.md"),
  );
  if (!path) throw new Error("There is no page");
  const file = join(dir, path);
  await testDisk.write(file, `\uFEFF${await testDisk.read(file)}`);
  expect(await pagesOf(dir)).toEqual(before);
});

describe("line ends of Windows", () => {
  test("in the files change no page, no record, no drift, and no problem", async () => {
    const { dir, useCases } = await workspace();
    await useCases.saveRecord.upsertRecord("glossary", {
      id: "word",
      term: "Word",
      definition: "One\nTwo",
    });
    const state = async () => {
      const now = open(dir);
      return {
        pages: await pagesOf(dir),
        record: await now.readContent.getRecord("glossary", "word"),
        drift: (await now.readSnapshot.getSnapshot()).drift,
        issues: (await now.validate.validateInitiative()).issues,
      };
    };
    const before = await state();
    const files = (await savedFiles(dir, "initiatives")).filter((path) =>
      /\.(md|json)$/.test(path),
    );
    for (const path of files) {
      const file = savedFile(dir, path);
      await file.write(windows(await file.text()));
    }
    expect(files).toContain("initiatives/a/pages/brief.md");
    expect(await state()).toEqual(before);
    expect(before.pages.find((p) => p.slug === "brief")).toMatchObject(PAGE);
  });

  test("in a text that is saved are not kept, and the returned revision is the one of the file", async () => {
    const { dir, useCases } = await workspace();
    const saved = await useCases.savePage.upsertPage({
      ...PAGE,
      summary: windows(PAGE.summary),
      guidance: "Read\r\nthis",
      body: windows(`${BODY}\n\nMore`),
    });
    const [read] = (await pagesOf(dir)).filter((p) => p.slug === "brief");
    expect(read).toMatchObject({
      revision: saved.revision,
      summary: PAGE.summary,
      guidance: "Read\nthis",
      body: `${BODY}\n\nMore`,
    });
    const { page } = await useCases.savePage.patchPage(
      "brief",
      [
        { find: "One line\r\nand another.", replace: "A\r\nB" },
        { section: "Goal", append: "C\r\nD" },
      ],
      saved.revision ? { ifRevision: saved.revision } : {},
    );
    expect(page.body).toContain("A\nB");
    expect(page.body).toEndWith("C\nD");
  });
});

describe("a new workspace", () => {
  const attributes = (dir: string) =>
    savedFile(dir, ".gitattributes")
      .text()
      .catch(() => null);

  test("tells Git to keep its line ends, also if it starts in the browser", async () => {
    const dir = newWorkspace();
    const events = new InMemoryEventBus();
    const { app } = await appOfSam({
      useCases: createTestUseCases(repositoryOf(dir), events),
      events,
      workspaceDir: dir,
      port: 0,
      selfDev: false,
    });
    expect(await attributes(dir)).toBeNull();
    const answer = await app.request("/api/initiatives", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "From the browser" }),
    });
    expect(answer.ok).toBe(true);
    expect(await attributes(dir)).toBe("* text=auto eol=lf\n");
  });

  test("keeps the file that somebody wrote, and an older workspace gets none", async () => {
    const own = newWorkspace();
    await savedFile(own, ".gitattributes").write("*.md text\n");
    const first = open(own).manageInitiatives;
    await first.createInitiative({ title: "A" });
    expect(await attributes(own)).toBe("*.md text\n");

    const { dir, useCases } = await workspace();
    await testDisk.unlink(join(dir, ".gitattributes"));
    await useCases.manageInitiatives.createInitiative({ title: "B" });
    expect(await attributes(dir)).toBeNull();
  });
});
