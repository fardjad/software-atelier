/** `atelier export` gets the website from the server, and writes it where `--out` says. */

import { afterEach, expect, test } from "bun:test";
import { mkdtemp, readdir, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { InMemoryEventBus } from "../../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { findServer } from "../../src/infrastructure/shared/find-server.ts";
import { closeServers, serverFor } from "../support/server.ts";
import { openAsSam } from "../support/signed-in.ts";

const ROOT = join(import.meta.dir, "../..");
const SCRIPT = join(ROOT, "scripts/export-pages.ts");

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  await closeServers();
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function workspace() {
  const base = await realpath(
    await mkdtemp(join(tmpdir(), "atelier-export-test-")),
  );
  cleanups.push(() => rm(base, { recursive: true, force: true }));
  const dir = join(base, ".atelier");
  const useCases = openAsSam(dir, new InMemoryEventBus(), {
    origin: "browser",
  });
  await useCases.manageInitiatives.createInitiative({ title: "Login" });
  return { base, dir };
}

async function run(command: readonly string[], cwd: string) {
  const child = Bun.spawn([process.execPath, ...command], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
  });
  cleanups.push(async () => {
    child.kill("SIGKILL");
    await child.exited;
  });
  const [out, err, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { out, err, code };
}

const FILES = [
  "assets/client.js",
  "assets/client.js.map",
  "assets/styles.css",
  "index.html",
];

const filesIn = async (dir: string) =>
  (await readdir(dir, { recursive: true }))
    .map((path) => path.replaceAll("\\", "/"))
    .filter((path) => path !== "assets")
    .sort();

const expectSite = async (dir: string) => {
  expect(await filesIn(dir)).toEqual(FILES);
  expect(await Bun.file(join(dir, "index.html")).text()).toContain("Login");
};

test("the script exports, also while a server runs, which goes on", async () => {
  const { base, dir } = await workspace();
  const exportTo = async (out: string) => {
    const done = await run([SCRIPT, "--workspace", dir, "--out", out], base);
    expect([done.code, done.err]).toEqual([0, ""]);
    await expectSite(join(base, out));
  };
  await exportTo("one");
  expect(await findServer(dir)).toBeNull();
  await serverFor(dir);
  const before = await findServer(dir);
  await exportTo("two");
  expect((await findServer(dir))?.commandSession).toBe(
    before?.commandSession ?? "",
  );
}, 60_000);
