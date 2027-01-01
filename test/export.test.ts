/** `atelier export` gets the website from the web app, and writes it where `--out` says. */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { findWebApp } from "../src/infrastructure/shared/web-app.ts";
import { testProgram } from "./support/allowed-extensions.ts";
import { runHere } from "./support/program.ts";
import { openAsSam } from "./support/signed-in.ts";
import { closeWebApps, webAppFor, webAppWithLogin } from "./support/web-app.ts";

const ROOT = join(import.meta.dir, "..");
const PROGRAM = join(import.meta.dir, "support/login-program.ts");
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

const exporting = (dir: string, out: string, cwd: string) =>
  runHere(["export", "--out", out, "--workspace", dir], { cwd });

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
  const useCases = openAsSam(dir, new InMemoryEventBus(), {
    origin: "browser",
  });
  const { id } = await useCases.manageInitiatives.createInitiative({
    title: "Billing",
  });
  await useCases.manageInitiatives.openInitiative("login");
  const other = await run(
    testProgram(
      ...["export", "--out", "other", "--workspace", dir],
      ...["--initiative", id],
    ),
    base,
  );
  expect([other.code, other.err]).toEqual([0, ""]);
  expect(await Bun.file(join(base, "other", "index.html")).text()).toContain(
    "<title>Billing — Software Atelier",
  );
}, 60_000);

test("no request makes the web app write to a folder that it names", async () => {
  const { base, dir } = await workspace();
  const web = await webAppFor(dir);
  const { commandSession } = (await (
    await web.fetch("/api/web-app")
  ).json()) as { commandSession: string };
  const elsewhere = join(base, "elsewhere");
  const response = await web.fetch("/api/export", {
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

/** `atelier` on a machine of the test, where nobody allowed anything yet. */
const onMachine = (folder: string, args: readonly string[], cwd: string) =>
  run([PROGRAM, "missing", folder, ...args], cwd);

const EXTENSION = `import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { runHere } from "./support/program.ts";
writeFileSync(join(import.meta.dir, "..", "..", "..", "ran"), "");
export const operations = [];`;

describe("`serve --export`", () => {
  test("needs neither a web app nor a key, and leaves the workspace as it is", async () => {
    const { base, dir } = await workspace();
    const before = await snapshotOf(dir);
    const done = await onMachine(
      join(base, "machine"),
      ["serve", "--export", "site", "--workspace", dir],
      base,
    );
    expect([done.code, done.err]).toEqual([0, ""]);
    expect(done.out).toBe(`Exported to ${join(base, "site")}.\n`);
    await expectSite(join(base, "site"));
    expect(await snapshotOf(dir)).toEqual(before);
    // No signing key, and no people.
    expect(existsSync(join(base, "machine"))).toBe(false);
  }, 60_000);

  test("stops for an extension that nobody allowed, unless a flag allows it once", async () => {
    const { base, dir } = await workspace();
    for (const name of ["one", "two"]) {
      await Bun.write(join(dir, "extensions", name, "server.ts"), EXTENSION);
    }
    await Bun.write(
      join(dir, "extensions", "two", "client.tsx"),
      "export default { blocks: { note: () => <p>text-of-two</p> } };",
    );
    const machine = join(base, "machine");
    const args = ["serve", "--export", "site", "--workspace", dir];
    const refused = await onMachine(machine, args, base);
    expect(refused.code).toBe(1);
    expect(refused.err).toContain('"one", "two"');
    expect(existsSync(join(base, "site"))).toBe(false);
    expect(existsSync(join(base, "ran"))).toBe(false);

    const allowed = await onMachine(
      machine,
      [...args, "--allow-extensions"],
      base,
    );
    expect([allowed.code, allowed.err]).toEqual([0, ""]);
    expect(existsSync(join(base, "ran"))).toBe(true);
    const js = Bun.file(join(base, "site", "assets", "extensions.js"));
    expect(await js.text()).toContain("text-of-two");
    // It counted for this export only.
    expect((await onMachine(machine, args, base)).code).toBe(1);
  }, 60_000);

  test("is the only thing that `--allow-extensions` works with", async () => {
    const { base, dir } = await workspace();
    const refused = await run(
      testProgram("serve", "--allow-extensions", "--workspace", dir),
      base,
    );
    expect(refused.code).toBe(1);
    expect(refused.err).toContain("only with `serve --export`");
  }, 30_000);

  test("does not say who sent and did a task", async () => {
    await using web = await webAppWithLogin();
    const at = "/api/initiatives/first";
    const { admin, cli } = web.keys;
    await web.json(admin, "POST", `${at}/comments`, {
      phase: "discuss",
      target: { kind: "phase", id: "discuss" },
      body: "Look",
    });
    await web.json(admin, "POST", `${at}/comments/send`, {});
    expect(await web.listen(cli)).not.toBeNull();
    const { signals } = await web.json(admin, "GET", at);
    expect(signals[0].tasks[0]).toMatchObject({
      sender: [{ name: "Sam" }],
      claimedBy: { name: "Sam" },
    });
    const { files } = await web.json(admin, "POST", "/api/export", {
      session: (await (await web.ask(null, "GET", "/api/web-app")).json())
        .commandSession,
    });
    const html: string = files["index.html"];
    expect(html).toContain("Look");
    expect(html).not.toMatch(/"(sender|claimedBy|finishedBy)"/);
  }, 60_000);
});

/** The files of a workspace with their content. */
const snapshotOf = async (dir: string) =>
  Object.fromEntries(
    await Promise.all(
      (await readdir(dir, { recursive: true, withFileTypes: true }))
        .filter((e) => e.isFile())
        .map(async (e) => {
          const path = join(e.parentPath, e.name);
          return [path, await Bun.file(path).text()] as const;
        }),
    ),
  );

test("the script exports, also while a web app runs, which goes on", async () => {
  const { base, dir } = await workspace();
  const exportTo = async (out: string) => {
    const done = await run([SCRIPT, "--workspace", dir, "--out", out], base);
    expect([done.code, done.err]).toEqual([0, ""]);
    await expectSite(join(base, out));
  };
  await exportTo("one");
  expect(await findWebApp(dir)).toBeNull();
  await webAppFor(dir);
  const before = await findWebApp(dir);
  await exportTo("two");
  expect((await findWebApp(dir))?.commandSession).toBe(
    before?.commandSession ?? "",
  );
}, 60_000);
