/** `atelier export` gets the website from the server, and writes it where `--out` says. */
import { afterEach, describe, expect, test } from "bun:test";
import { dirname, join } from "node:path";
import { trialMachine } from "../scripts/trial-machine.ts";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { shellQuote } from "../src/infrastructure/shared/shell-quote.ts";
import { MACHINE } from "./support/allowed-extensions.ts";
import { testDisk } from "./support/memory-disk.ts";
import { runHere } from "./support/program.ts";
import { closeServers, serverFor, serverWithLogin } from "./support/server.ts";
import { openAsSam } from "./support/signed-in.ts";
import { contentOf, newWorkspace, savedFile } from "./support/workspace.ts";

afterEach(closeServers);

/** The workspace is the only thing in its folder. */
async function workspace() {
  const dir = newWorkspace();
  const useCases = openAsSam(dir, new InMemoryEventBus(), {
    origin: "browser",
  });
  await useCases.manageInitiatives.createInitiative({ title: "Login" });
  return { base: dirname(dir), dir };
}

const exporting = (dir: string, out: string, cwd: string) =>
  runHere(["export", "--out", out, "--workspace", dir], { cwd });

const expectSite = async (dir: string) => {
  expect((await testDisk.list(dir)).toSorted()).toEqual([
    "assets",
    "index.html",
  ]);
  expect((await testDisk.list(join(dir, "assets"))).toSorted()).toEqual([
    "client.js",
    "client.js.map",
    "styles.css",
  ]);
  expect(await testDisk.read(join(dir, "index.html"))).toContain("Login");
};

test("writes to a folder of the command, which the server never gets", async () => {
  const { base, dir } = await workspace();
  await serverFor(dir);
  // Relative to where the command runs, and not to where the server does.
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
  const other = await runHere(
    [
      ...["export", "--out", "other", "--workspace", dir],
      ...["--initiative", id],
    ],
    { cwd: base },
  );
  expect([other.code, other.err]).toEqual([0, ""]);
  expect(await testDisk.read(join(base, "other", "index.html"))).toContain(
    "<title>Billing — Software Atelier",
  );
});

test("no request makes the server write to a folder that it names", async () => {
  const { base, dir } = await workspace();
  const web = await serverFor(dir);
  const { commandSession } = (await (
    await web.fetch("/api/server")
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
  expect(await testDisk.list(base)).toEqual([".atelier"]);
});

test("needs the server, and writes nothing without it", async () => {
  const { base, dir } = await workspace();
  const refused = await exporting(dir, join(base, "site"), base);
  expect(refused.code).toBe(1);
  expect(refused.err).toContain(`atelier serve --workspace ${shellQuote(dir)}`);
  expect(testDisk.kind(join(base, "site"))).toBeNull();
});

/** `atelier` on a machine of the test, where nobody allowed anything yet. */
const onMachine = (folder: string, args: readonly string[], cwd: string) =>
  runHere(args, {
    cwd,
    machine: {
      ...trialMachine(folder, { passwordStore: false, disk: testDisk }),
      clientDir: MACHINE.clientDir,
      build: MACHINE.build,
    },
  });

describe("`serve --export`", () => {
  test("needs neither a server nor a key, and leaves the workspace as it is", async () => {
    const { base, dir } = await workspace();
    const before = await contentOf(dir);
    const done = await onMachine(
      join(base, "machine"),
      ["serve", "--export", "site", "--workspace", dir],
      base,
    );
    expect([done.code, done.err]).toEqual([0, ""]);
    expect(done.out).toBe(`Exported to ${join(base, "site")}.\n`);
    await expectSite(join(base, "site"));
    expect(await contentOf(dir)).toEqual(before);
    // No signing key, and no people.
    expect(testDisk.kind(join(base, "machine"))).toBeNull();
  });

  test("stops for an extension that nobody allowed, unless a flag allows it once", async () => {
    const { base, dir } = await workspace();
    const ran = () => Reflect.get(globalThis, dir);
    for (const name of ["one", "two"]) {
      await savedFile(dir, "extensions", name, "server.ts").write(
        `globalThis[${JSON.stringify(dir)}] = true;`,
      );
    }
    await savedFile(dir, "extensions", "two", "client.tsx").write(
      "export default { blocks: { note: () => <p>text-of-two</p> } };",
    );
    const machine = join(base, "machine");
    const args = ["serve", "--export", "site", "--workspace", dir];
    const refused = await onMachine(machine, args, base);
    expect(refused.code).toBe(1);
    expect(refused.err).toContain('"one", "two"');
    expect(testDisk.kind(join(base, "site"))).toBeNull();
    expect(ran()).toBeUndefined();

    const allowed = await onMachine(
      machine,
      [...args, "--allow-extensions"],
      base,
    );
    expect([allowed.code, allowed.err]).toEqual([0, ""]);
    expect(ran()).toBe(true);
    const js = join(base, "site", "assets", "extensions.js");
    expect(await testDisk.read(js)).toContain("text-of-two");
    // It counted for this export only.
    expect((await onMachine(machine, args, base)).code).toBe(1);
  });

  test("is the only thing that `--allow-extensions` works with", async () => {
    const { base, dir } = await workspace();
    const refused = await runHere(
      ["serve", "--allow-extensions", "--workspace", dir],
      { cwd: base },
    );
    expect(refused.code).toBe(1);
    expect(refused.err).toContain("only with `serve --export`");
  });

  test("does not say who sent and did a task", async () => {
    await using web = await serverWithLogin();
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
      session: (await (await web.ask(null, "GET", "/api/server")).json())
        .commandSession,
    });
    const html: string = files["index.html"];
    expect(html).toContain("Look");
    expect(html).not.toMatch(/"(sender|claimedBy|finishedBy)"/);
  });
});
