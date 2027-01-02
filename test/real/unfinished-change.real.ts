/** A change of several files is finished after the system killed the program that saved it. */
import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { InMemoryEventBus } from "../../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { journalPath } from "../../src/infrastructure/adapters/persistence/unfinished-change.ts";
import { createTestUseCases } from "../support/atelier.ts";
import { KILLED } from "../support/stop-program.ts";
import { newWorkspace, repositoryOf } from "../support/workspace.ts";

const page = (slug: string) => ({
  slug,
  phase: "discuss",
  title: slug,
  summary: "",
  body: "Old.",
});

test("a program can be killed again during the repair, and two programs repair it once", async () => {
  const dir = newWorkspace();
  const useCases = createTestUseCases(
    repositoryOf(dir),
    new InMemoryEventBus(),
  );
  await useCases.manageInitiatives.createInitiative({ title: "A" });
  for (const slug of ["one", "two", "three", "gone"]) {
    await useCases.savePage.upsertPage(page(slug));
  }
  // In real processes, where only the system releases the lock of one that is killed.
  const start = async (action: "save" | "repair", at = "") => {
    const child = Bun.spawn(
      [
        process.execPath,
        join(import.meta.dir, "../support/change-process.ts"),
        ...[action, dir, at],
      ],
      { stdout: "pipe", stderr: "inherit" },
    );
    const out = await new Response(child.stdout).text();
    await child.exited;
    return {
      ended: child.signalCode ?? child.exitCode,
      replaced: out.split("\n").filter(Boolean).length,
    };
  };
  expect((await start("save", "1")).ended).toBe(KILLED);
  const { files } = JSON.parse(await readFile(journalPath(dir), "utf8"));
  expect((await start("repair", "2")).ended).toBe(KILLED);
  expect(existsSync(journalPath(dir))).toBe(true);

  const both = await Promise.all([start("repair"), start("repair")]);
  expect(both.map((r) => r.ended)).toEqual([0, 0]);
  // One replacement before the first crash, and two during the repair before the second one.
  expect(both.map((r) => r.replaced).sort()).toEqual([0, 2]);
  expect(existsSync(journalPath(dir))).toBe(false);
  for (const { path, content } of files) {
    const saved = await readFile(join(dir, path), "utf8").catch(() => null);
    expect([path, saved]).toEqual([path, content]);
  }
});
