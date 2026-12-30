/** `atelier export` gets the website from the web app, and writes it where `--out` says. */
import { afterEach, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { FilesystemRepository } from "../src/infrastructure/adapters/persistence/filesystem-repository.ts";
import { findWebApp } from "../src/infrastructure/shared/web-app.ts";
import { EMBEDDED_PLAYBOOK_BUNDLES } from "../src/playbooks/index.ts";
import { createTestUseCases } from "./support/atelier.ts";
import { closeWebApps, webAppFor } from "./support/web-app.ts";

const ROOT = join(import.meta.dir, "..");
const BIN = join(ROOT, "src/bin.ts");
const SCRIPT = join(ROOT, "scripts/export-pages.ts");

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  await closeWebApps();
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function workspace() {
  const base = await realpath(
    await mkdtemp(join(tmpdir(), "atelier-export-test-")),
  );
  cleanups.push(() => rm(base, { recursive: true, force: true }));
  const dir = join(base, ".atelier");
  const useCases = createTestUseCases(
    new FilesystemRepository(dir, EMBEDDED_PLAYBOOK_BUNDLES),
    new InMemoryEventBus(),
    { origin: "browser" },
  );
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

const exporting = (dir: string, out: string, cwd: string) =>
  run([BIN, "export", "--out", out, "--workspace", dir], cwd);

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

test("writes to a folder of the command, which the web app never gets", async () => {
  const { base, dir } = await workspace();
  await webAppFor(dir);
  // Relative to where the command runs, and not to where the web app does.
  const done = await exporting(dir, "site", base);
  expect([done.code, done.err]).toEqual([0, ""]);
  expect(done.out).toBe(`Exported to ${join(base, "site")}.\n`);
  await expectSite(join(base, "site"));

  // Another initiative than the open one.
  const useCases = createTestUseCases(
    new FilesystemRepository(dir, EMBEDDED_PLAYBOOK_BUNDLES),
    new InMemoryEventBus(),
    { origin: "browser" },
  );
  const { id } = await useCases.manageInitiatives.createInitiative({
    title: "Billing",
  });
  await useCases.manageInitiatives.openInitiative("login");
  const other = await run(
    [
      ...[BIN, "export", "--out", "other", "--workspace", dir],
      ...["--initiative", id],
    ],
    base,
  );
  expect([other.code, other.err]).toEqual([0, ""]);
  expect(await Bun.file(join(base, "other", "index.html")).text()).toContain(
    "<title>Billing — Software Atelier",
  );
}, 60_000);

test("no request makes the web app write to a folder that it names", async () => {
  const { base, dir } = await workspace();
  const { server } = await webAppFor(dir);
  const url = `http://127.0.0.1:${server.port}`;
  const { commandSession } = (await (
    await fetch(`${url}/api/web-app`)
  ).json()) as { commandSession: string };
  const elsewhere = join(base, "elsewhere");
  const response = await fetch(`${url}/api/export`, {
    method: "POST",
    body: JSON.stringify({
      session: commandSession,
      out: elsewhere,
      outDir: elsewhere,
    }),
  });
  const answer = (await response.json()) as { files: Record<string, string> };
  expect(Object.keys(answer.files)).toContain("index.html");
  expect(existsSync(elsewhere)).toBe(false);
  expect((await readdir(base)).sort()).toEqual([".atelier"]);
}, 60_000);

test("needs the web app, and writes nothing without it", async () => {
  const { base, dir } = await workspace();
  const refused = await exporting(dir, join(base, "site"), base);
  expect(refused.code).toBe(1);
  expect(refused.err).toContain(`atelier serve --workspace ${dir}`);
  expect(existsSync(join(base, "site"))).toBe(false);
}, 30_000);

test("the script starts a web app for the export, and stops it", async () => {
  const { base, dir } = await workspace();
  const done = await run([SCRIPT, "--workspace", dir, "--out", "site"], base);
  expect([done.code, done.err]).toEqual([0, ""]);
  await expectSite(join(base, "site"));
  expect(await findWebApp(dir)).toBeNull();
}, 60_000);

test("the script uses a web app that runs, and leaves it running", async () => {
  const { base, dir } = await workspace();
  await webAppFor(dir);
  const before = await findWebApp(dir);
  const done = await run([SCRIPT, "--workspace", dir, "--out", "site"], base);
  expect([done.code, done.err]).toEqual([0, ""]);
  expect(done.out).not.toContain("Atelier running");
  await expectSite(join(base, "site"));
  expect((await findWebApp(dir))?.commandSession).toBe(
    before?.commandSession ?? "",
  );
}, 60_000);
