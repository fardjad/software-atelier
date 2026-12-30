import { afterEach, expect, spyOn, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import {
  loadWorkspaceExtensions,
  registerExtensionPlaybooks,
} from "../src/infrastructure/adapters/extensions/workspace-extensions.ts";
import { FilesystemRepository } from "../src/infrastructure/adapters/persistence/filesystem-repository.ts";
import { startAtelierServer } from "../src/infrastructure/web-server/server.ts";
import { EMBEDDED_PLAYBOOK_BUNDLES } from "../src/playbooks/index.ts";
import { createTestUseCases } from "./support/atelier.ts";
import { closeWebApps, webAppFor } from "./support/web-app.ts";

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  await closeWebApps();
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const RFC = `
const phase = (id, order) => ({
  id, label: id, shortLabel: id, order, defaultEnabled: true,
  cover: { goal: "", instructions: "", outcomes: [] }, completionCriteria: [],
});
export const playbookBundle = {
  manifest: {
    id: "rfc", name: "RFC", description: "", version: "1.0.0",
    phases: [phase("draft", 1), phase("review", 2)], templates: [],
  },
  collections: [{
    id: "rfcs", label: "RFCs", cardinality: "list",
    validate: (data) => data,
    summarize: (data, id) => ({ title: id, searchText: "" }),
  }],
  checkRecordSave: ({ input, previous, origin, comments }) => {
    if (input.forbidden) throw new Error("This RFC is not allowed.");
    return { ...input, origin, comments: comments.length, first: previous === null };
  },
};
`;

async function workspace(extensions: Readonly<Record<string, string>>) {
  const dir = await mkdtemp(join(tmpdir(), "atelier-ext-"));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  for (const [name, code] of Object.entries(extensions)) {
    await mkdir(join(dir, "extensions", name), { recursive: true });
    await Bun.write(join(dir, "extensions", name, "server.js"), code);
  }
  return dir;
}

async function open(dir: string) {
  const events = new InMemoryEventBus();
  const useCases = createTestUseCases(
    new FilesystemRepository(dir, EMBEDDED_PLAYBOOK_BUNDLES),
    events,
  );
  registerExtensionPlaybooks(
    useCases.loadPlaybooks,
    await loadWorkspaceExtensions(dir),
  );
  return { useCases, events };
}

async function cli(dir: string, ...args: readonly string[]) {
  await webAppFor(dir);
  const proc = Bun.spawn(
    [
      ...[process.execPath, "src/bin.ts", ...args],
      ...["--format", "json", "--workspace", dir],
    ],
    { stdout: "pipe", stderr: "pipe" },
  );
  const [stdout, stderr, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { stdout, stderr, code };
}

test("the CLI uses the Playbook of an extension, including its save check", async () => {
  const dir = await workspace({ rfc: RFC, broken: "export const a = ;" });
  const created = await cli(
    dir,
    ...["initiative", "create", "--title", "X", "--playbook", "rfc"],
  );
  expect(created.stderr).toContain('extension "broken" was not loaded');
  expect(JSON.parse(created.stdout)).toMatchObject({
    playbookId: "rfc",
    enabledPhases: ["draft", "review"],
  });

  const upsert = (data: object) =>
    cli(
      dir,
      ...["rfc", "record", "upsert", "rfcs", "--id", "one"],
      ...["--json", JSON.stringify(data)],
    );
  expect((await upsert({ title: "A" })).code).toBe(0);
  const { useCases } = await open(dir);
  expect(
    (await useCases.readContent.getRecord("rfcs", "one"))?.data,
  ).toMatchObject({
    title: "A",
    origin: "cli",
    comments: 0,
    first: true,
  });

  const rejected = await upsert({ title: "B", forbidden: true });
  expect(rejected.code).toBe(1);
  expect(rejected.stderr).toContain("This RFC is not allowed.");
  expect(
    (await useCases.readContent.getRecord("rfcs", "one"))?.data.title,
  ).toBe("A");
}, 20_000);

test("an initiative whose Playbook is missing can be read but not changed", async () => {
  const errors = spyOn(console, "error").mockImplementation(() => {});
  cleanups.push(async () => errors.mockRestore());

  const dir = await workspace({ rfc: RFC });
  const before = await open(dir);
  const { id } = await before.useCases.manageInitiatives.createInitiative({
    title: "X",
    playbookId: "rfc",
  });
  await before.useCases.savePage.upsertPage({
    slug: "p",
    phase: "draft",
    title: "P",
    summary: "",
    body: "text",
  });
  const settings = join(dir, "initiatives", id, "initiative.json");
  const stored = await readFile(settings, "utf8");

  await rm(join(dir, "extensions", "rfc"), { recursive: true });
  const { useCases, events } = await open(dir);
  const { server, close } = await startAtelierServer({
    useCases,
    events,
    workspaceDir: dir,
    port: 0,
    selfDev: false,
  });
  cleanups.push(close);

  expect((await useCases.readContent.getPage("p"))?.body).toBe("text");
  expect((await useCases.validate.validateInitiative()).issues).toMatchObject([
    { code: "playbook-not-loaded" },
  ]);
  const message = /"rfc" is not loaded, so "X" can only be read/;
  await expect(
    useCases.savePage.patchPage("p", [{ find: "text", replace: "new" }]),
  ).rejects.toThrow(message);
  await expect(useCases.sendSignal.send({ tasks: [] })).rejects.toThrow(
    message,
  );
  const res = await fetch(
    `http://localhost:${server.port}/api/initiatives/${id}`,
    {
      method: "PATCH",
      body: JSON.stringify({ title: "Y" }),
    },
  );
  expect(res.status).toBe(400);
  expect(await readFile(settings, "utf8")).toBe(stored);
}, 20_000);

test("a running listener continues once a broken extension is fixed", async () => {
  // The mistake is in a file that the extension imports, not in the extension itself.
  const entry = 'export { playbookBundle } from "./helper.js";';
  const dir = await workspace({ rfc: entry });
  const helper = join(dir, "extensions", "rfc", "helper.js");
  await Bun.write(helper, RFC);
  const { useCases } = await open(dir);
  await useCases.manageInitiatives.createInitiative({
    title: "X",
    playbookId: "rfc",
  });
  await useCases.comments.addComment({
    phase: "draft",
    target: { kind: "page", id: "p", label: "P" },
    body: "Do this",
  });
  await useCases.comments.sendQueuedComments();

  await Bun.write(helper, "export const playbookBundle = ;");
  /** Starts the program, and lets the test wait for what it says. */
  const start = (...args: readonly string[]) => {
    const child = Bun.spawn(
      [process.execPath, "src/bin.ts", ...args, "--workspace", dir],
      { stdout: "pipe", stderr: "pipe" },
    );
    cleanups.push(async () => {
      child.kill("SIGKILL");
      await child.exited;
    });
    const said = { out: "", err: "" };
    for (const [key, stream] of [
      ["out", child.stdout],
      ["err", child.stderr],
    ] as const) {
      void (async () => {
        const decoder = new TextDecoder();
        for await (const chunk of stream) said[key] += decoder.decode(chunk);
      })();
    }
    const waitFor = async (key: "out" | "err", text: string) => {
      const until = Date.now() + 10_000;
      while (!said[key].includes(text)) {
        if (Date.now() > until) throw new Error(`Not said: ${said.err}`);
        await Bun.sleep(50);
      }
    };
    return { child, said, waitFor };
  };
  const serve = async () => {
    const web = start("serve", "--port", "0");
    await web.waitFor("out", "Atelier running");
    return web.child;
  };
  const web = await serve();
  const listener = start(
    "listen",
    ...["--agent", "tester", "--once"],
    ...["--initiative", (await useCases.manageInitiatives.getInitiative()).id],
  );
  await listener.waitFor("err", "is held back");
  expect(listener.said.err).toContain('extension "rfc" was not loaded');

  // The web app reads the code of an extension when it starts, so the listener waits for that.
  await Bun.write(helper, RFC);
  await listener.waitFor("err", "runs older code");
  expect(listener.said.out).toBe("");
  web.kill();
  await web.exited;
  await listener.waitFor("err", "Waiting for the web app");
  await serve();

  expect(await listener.child.exited).toBe(0);
  await listener.waitFor("out", "Do this");
  expect(JSON.parse(listener.said.out).tasks[0].message).toBe("Do this");
}, 30_000);
