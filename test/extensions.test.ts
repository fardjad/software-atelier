import { afterEach, expect, spyOn, test } from "bun:test";
import { join } from "node:path";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { registerExtensionPlaybooks } from "../src/infrastructure/adapters/extensions/workspace-extensions.ts";
import { EMBEDDED_PLAYBOOK_BUNDLES } from "../src/playbooks/index.ts";
import { loadExtensions } from "./support/allowed-extensions.ts";
import { testDisk } from "./support/memory-disk.ts";
import { runHere, startHere } from "./support/program.ts";
import { openAsSam } from "./support/signed-in.ts";
import {
  closeWebApps,
  startWebAppOfSam,
  webAppFor,
} from "./support/web-app.ts";
import { newWorkspace, savedFile } from "./support/workspace.ts";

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
  const dir = newWorkspace();
  for (const [name, code] of Object.entries(extensions)) {
    await savedFile(dir, "extensions", name, "server.js").write(code);
  }
  return dir;
}

async function open(dir: string) {
  const events = new InMemoryEventBus();
  const useCases = openAsSam(dir, events);
  registerExtensionPlaybooks(useCases.loadPlaybooks, await loadExtensions(dir));
  return { useCases, events };
}

async function cli(dir: string, ...args: readonly string[]) {
  await webAppFor(dir);
  const { out, err, code } = await runHere([
    ...args,
    ...["--format", "json", "--workspace", dir],
  ]);
  return { stdout: out, stderr: err, code };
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
  const settings = savedFile(dir, "initiatives", id, "initiative.json");
  const stored = await settings.text();

  await testDisk.removeTree(join(dir, "extensions", "rfc"));
  const { useCases, events } = await open(dir);
  const { server, close, fetch } = await startWebAppOfSam({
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
  expect(await settings.text()).toBe(stored);
}, 20_000);

test("a running listener holds work back until the Playbook of its extension is loaded", async () => {
  // The mistake is in a file that the extension imports, not in the extension itself.
  const dir = await workspace({
    rfc: 'export { playbookBundle } from "./helper.js";',
  });
  await savedFile(dir, "extensions", "rfc", "helper.js").write(
    "export const playbookBundle = ;",
  );
  const loaded = await loadExtensions(await workspace({ rfc: RFC }));
  const useCases = openAsSam(dir, new InMemoryEventBus());
  registerExtensionPlaybooks(useCases.loadPlaybooks, loaded);
  const { id } = await useCases.manageInitiatives.createInitiative({
    title: "X",
    playbookId: "rfc",
  });
  await useCases.comments.addComment({
    phase: "draft",
    target: { kind: "page", id: "p", label: "P" },
    body: "Do this",
  });
  await useCases.comments.sendQueuedComments();

  await webAppFor(dir);
  const listener = startHere([
    ...["listen", "--agent", "tester", "--once"],
    ...["--initiative", id, "--workspace", dir],
  ]);
  cleanups.push(listener.stop);
  await listener.waitFor("err", "is held back");
  expect(listener.err()).toContain('extension "rfc" was not loaded');
  expect(listener.out()).toBe("");

  // Bun loads the code of a path only once, so the next web app has the Playbook without the file.
  await closeWebApps();
  await testDisk.removeTree(join(dir, "extensions", "rfc"));
  await webAppFor(dir, [
    ...EMBEDDED_PLAYBOOK_BUNDLES,
    ...loaded.flatMap(({ module }) => module.playbookBundle ?? []),
  ]);
  expect(await listener.ended).toBe(0);
  expect(JSON.parse(listener.out()).tasks[0].message).toBe("Do this");
}, 30_000);
