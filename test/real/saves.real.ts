/** Saving a file that other programs have open. Windows is strict about this, and others are not. */
import { afterEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { InMemoryEventBus } from "../../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import {
  DISK,
  replaceFile,
} from "../../src/infrastructure/adapters/persistence/disk.ts";
import { createTestUseCases } from "../support/atelier.ts";
import { deleteFolder } from "../support/delete-folder.ts";
import { contentOf } from "../support/open-file.ts";
import { newWorkspace, repositoryOf } from "../support/workspace.ts";

const isWindows = process.platform === "win32";

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const clean of cleanups.splice(0).reverse()) await clean();
});

async function temporaryFolder() {
  const dir = await mkdtemp(join(tmpdir(), "atelier-saves-"));
  cleanups.push(() => deleteFolder(dir));
  return dir;
}

/** Another program that has the file open when this returns. */
async function opens(...args: readonly string[]) {
  const child = Bun.spawn(
    [
      process.execPath,
      join(import.meta.dir, "../support/open-file.ts"),
      ...args,
    ],
    { stdin: "pipe", stdout: "pipe", stderr: "inherit" },
  );
  cleanups.push(async () => {
    child.kill("SIGKILL");
    await child.exited;
  });
  const output = child.stdout.getReader();
  await output.read();
  return {
    stop: async () => {
      await child.stdin.end();
      const { value } = await output.read();
      return JSON.parse(new TextDecoder().decode(value)) as {
        readonly reads: number;
        readonly broken: number;
      };
    },
  };
}

const SAVES = 500;

test("every save works while three programs read the file, and they never see half of one", async () => {
  const path = join(await temporaryFolder(), "page.md");
  await writeFile(path, contentOf(0));
  const readers = await Promise.all(
    Array.from({ length: 3 }, () => opens("read", path)),
  );
  const failed: unknown[] = [];
  for (let n = 1; n <= SAVES; n++) {
    await replaceFile(DISK, path, contentOf(n)).catch((e) => failed.push(e));
  }
  const seen = await Promise.all(readers.map((r) => r.stop()));
  console.log(`${failed.length} of ${SAVES} saves failed`);
  expect(failed).toEqual([]);
  expect(seen.map((s) => s.broken)).toEqual([0, 0, 0]);
  expect(seen.every((s) => s.reads > 0)).toBe(true);
  expect(await readFile(path, "utf8")).toBe(contentOf(SAVES));
}, 60_000);

test("a file with a long path is replaced, and so is a folder", async () => {
  const dir = await temporaryFolder();
  const deep = join(dir, ...Array.from({ length: 6 }, () => "x".repeat(50)));
  await mkdir(deep, { recursive: true });
  const path = join(deep, "page.md");
  expect(path.length).toBeGreaterThan(300);
  for (const text of ["one", "two"]) await replaceFile(DISK, path, text);
  expect(await readFile(path, "utf8")).toBe("two");
  const other = join(dir, "other");
  await DISK.rename(deep, other);
  expect(await readFile(join(other, "page.md"), "utf8")).toBe("two");
});

test.skipIf(!isWindows)(
  "a page is saved and deleted although a program keeps everybody from it for a moment",
  async () => {
    const dir = newWorkspace();
    const useCases = createTestUseCases(
      repositoryOf(dir),
      new InMemoryEventBus(),
    );
    await useCases.manageInitiatives.createInitiative({ title: "A" });
    const save = (body: string) =>
      useCases.savePage.upsertPage({
        ...{ slug: "one", phase: "discuss", title: "One", summary: "", body },
      });
    await save("Old.");
    const path = join(dir, "initiatives/a/pages/one.md");
    await opens("hold", path, "700");
    await save("New.");
    expect(await readFile(path, "utf8")).toContain("New.");
    await opens("hold", path, "700");
    await useCases.deletePages.deletePages({ pages: ["one"] });
    expect(DISK.kind(path)).toBeNull();
  },
  60_000,
);

test.skipIf(!isWindows)(
  "a save that does not work names the file, and that another program has it open",
  async () => {
    const path = join(await temporaryFolder(), "page.md");
    await writeFile(path, "old");
    await opens("hold", path, "10000");
    const error = await replaceFile(DISK, path, "new").catch((e) => e);
    expect(error.code).toMatch(/^(EBUSY|EPERM|EACCES)$/);
    expect(error.message).toContain(path);
    expect(error.message).toContain("Another program has it open");
  },
  60_000,
);
