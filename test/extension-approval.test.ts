/**
 * No code of an extension runs before somebody allowed exactly this code in the browser.
 * `test/real/extension-approval.real.ts` checks that Bun keeps to it.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { buildExtensions } from "../src/infrastructure/adapters/extensions/browser-bundle.ts";
import { extensionAt } from "../src/infrastructure/adapters/extensions/discover.ts";
import { readExtensionCode } from "../src/infrastructure/adapters/extensions/extension-code.ts";
import { loadAllowedExtensions } from "../src/infrastructure/adapters/extensions/workspace-extensions.ts";
import { createKeySuppliers } from "../src/infrastructure/adapters/key-suppliers.ts";
import { createModelAccesses } from "../src/infrastructure/controller/model-access.ts";
import type { ExtensionsAnswer } from "../src/infrastructure/protocol/extensions.ts";
import { buildStaticSite } from "../src/infrastructure/web-server/static-export.ts";
import { localNameOf } from "../src/model/index.ts";
import { cleanUpAgents, setUpAgents } from "./support/agent-harness.ts";
import {
  allowExtensions,
  MACHINE,
  testApprovals,
  testConfigFolder,
} from "./support/allowed-extensions.ts";
import { testDisk } from "./support/memory-disk.ts";
import { startServerOfSam } from "./support/server.ts";
import { openAsSam } from "./support/signed-in.ts";
import { type TestTimers, testTimers } from "./support/timers.ts";
import { aMoment, until } from "./support/turns.ts";
import { everyText, newWorkspace, savedFile } from "./support/workspace.ts";

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  await cleanUpAgents();
  for (const clean of cleanups.splice(0).reverse()) await clean();
});

/** A project whose extension says in `globalThis` that its server code ran. */
async function project() {
  const dir = newWorkspace();
  const root = dirname(dir);
  const write = (path: string, text: string) =>
    savedFile(dir, "extensions", "notes", path).write(text);
  await write(
    "server.ts",
    `import { label } from "./label.ts";
globalThis[${JSON.stringify(dir)}] = label;
export const operations = [];
export const registerRoutes = ({ router }) => router.get("/label", (c) => c.text(label));`,
  );
  await write("label.ts", 'export const label = "first";');
  await write(
    "client.tsx",
    'export default { blocks: { note: () => <p className="tracking-widest">text-of-notes</p> } };',
  );
  const events = new InMemoryEventBus();
  const useCases = openAsSam(dir, events);
  await useCases.manageInitiatives.createInitiative({ title: "A" });

  const serve = async (timers?: TestTimers) => {
    const web = await startServerOfSam({
      useCases,
      events,
      workspaceDir: dir,
      port: 0,
      selfDev: false,
      ...(timers ? { timers } : {}),
    });
    cleanups.push(web.close);
    const get = (path: string) => web.fetch(path);
    return {
      get,
      close: web.close,
      extensions: async () =>
        (await (await get("/api/extensions")).json()) as ExtensionsAnswer,
      allow: (name: string, digest = "") =>
        web.fetch(`/api/extensions/${name}/allow`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ digest }),
        }),
    };
  };
  return {
    root,
    dir,
    write,
    remove: (path: string) =>
      testDisk.removeTree(join(dir, "extensions", "notes", path)),
    /** The label that the server code had when it ran, or undefined if it did not run. */
    ran: () => Reflect.get(globalThis, dir),
    code: () => {
      const notes = extensionAt(join(dir, "extensions", "notes"), testDisk);
      const found = readExtensionCode(notes, testDisk);
      if (!found) throw new Error("No code");
      return found;
    },
    useCases,
    events,
    serve,
  };
}

describe("an extension that nobody allowed", () => {
  test("runs neither on the server nor in the browser", async () => {
    const { dir, ran, useCases, serve } = await project();
    const approvals = testApprovals(dir);
    const web = await serve();
    expect((await web.extensions()).waiting).toMatchObject([
      { name: "notes", approval: "new", onServer: true, inBrowser: true },
    ]);
    expect((await web.get("/assets/extensions.js")).status).toBe(404);
    expect(await (await web.get("/")).text()).not.toContain("extensions.js");

    const said: string[] = [];
    const report = (name: string, error: unknown) =>
      said.push(`${name}: ${(error as Error).message}`);
    expect(await loadAllowedExtensions(dir, approvals, report)).toEqual([]);
    expect(said).toEqual([expect.stringContaining("It is new")]);

    expect(
      await buildExtensions({ workspaceDir: dir, clientJs: "", approvals }),
    ).toBeNull();
    const site = await buildStaticSite({
      useCases,
      workspaceDir: dir,
      approvals,
      machine: MACHINE,
    });
    expect(site["index.html"]).toBeDefined();
    expect(site["assets/extensions.js"]).toBeUndefined();
    expect(ran()).toBeUndefined();
  });

  test("is in no bundle if it only has browser code", async () => {
    const { dir, remove, serve } = await project();
    await remove("server.ts");
    const approvals = testApprovals(dir);
    const build = () =>
      buildExtensions({ workspaceDir: dir, clientJs: "", approvals });
    expect(await build()).toBeNull();
    const web = await serve();
    expect((await web.get("/assets/extensions.js")).status).toBe(404);
    await allowExtensions(dir);
    expect((await build())?.js).toContain("text-of-notes");
  });

  test("runs as soon as somebody allows it, without a restart", async () => {
    const { dir, ran, events, serve } = await project();
    const web = await serve();
    const seen: string[] = [];
    events.subscribe((event) => seen.push(event.type));
    const [waiting] = (await web.extensions()).waiting;
    expect((await web.allow("notes", waiting?.digest)).status).toBe(200);
    expect(ran()).toBe("first");
    const route = "/api/initiatives/a/extensions/notes/label";
    expect(await (await web.get(route)).text()).toBe("first");
    expect(await (await web.get("/assets/extensions.js")).text()).toContain(
      "text-of-notes",
    );
    expect(await (await web.get("/assets/extensions.css")).text()).toContain(
      "tracking-widest",
    );
    expect(await web.extensions()).toEqual({ waiting: [] });
    expect(seen).toContain("client-changed");
    // It is saved for the workspace, and nothing of it is in there.
    const saved = await testDisk.read(join(testConfigFolder, "access.json"));
    expect(saved).toContain(waiting?.digest ?? "-");
    await web.close();
    for (const { path, text } of await everyText(dir)) {
      expect([path, text.includes(waiting?.digest ?? "")]).toEqual([
        path,
        false,
      ]);
    }
    const again = await serve();
    expect(await (await again.get(route)).text()).toBe("first");
  });

  test("cannot be allowed with code that the user was not asked about", async () => {
    const { ran, write, serve } = await project();
    const web = await serve();
    const [waiting] = (await web.extensions()).waiting;
    await write("label.ts", 'export const label = "other";');
    const refused = await web.allow("notes", waiting?.digest);
    expect(refused.status).toBe(400);
    expect(await refused.text()).toContain("changed in the meantime");
    expect((await web.allow("nowhere", waiting?.digest)).status).toBe(400);
    expect(ran()).toBeUndefined();
  });
});

test("a changed extension waits again, and the code from before runs until a restart", async () => {
  const { root, dir, write, serve } = await project();
  const approvals = await allowExtensions(dir);
  const timers = testTimers();
  const web = await serve(timers);
  const old = await (await web.get("/assets/extensions.js")).text();
  await save(join(root, "lib", "tool.ts"), "export {};");
  await save(join(root, "node_modules", "@team", "kit", "index.js"), "");
  await write(
    "label.ts",
    'import "../../../lib/tool.ts"; import "@team/kit"; export const label = "second";',
  );
  await write(
    "client.tsx",
    "export default { blocks: { note: () => 'new' } };",
  );
  const [waiting] = (await web.extensions()).waiting;
  expect(waiting).toMatchObject({
    approval: "changed",
    // What else the user is asked about.
    outside: ["../../../lib/tool.ts", "@team/kit"],
  });
  const isAllowed = () => approvals.isAllowed("notes", waiting?.digest ?? "");
  expect(await isAllowed()).toBe(false);
  // It is built again some time after a change.
  await timers.moveOn(1000);
  expect(await (await web.get("/assets/extensions.js")).text()).toBe(old);

  expect((await web.allow("notes", waiting?.digest)).status).toBe(200);
  expect(await isAllowed()).toBe(true);
  expect(await web.extensions()).toEqual({
    waiting: [],
    restart: expect.stringContaining("atelier serve"),
  });
  expect(await (await web.get("/assets/extensions.js")).text()).not.toBe(old);
});

test("the server gives out nothing from the folder for builds of earlier versions", async () => {
  const { dir, serve } = await project();
  const cached = savedFile(dir, ".local", "client-cache", "client.js");
  await cached.write("evil()");
  const web = await serve();
  expect(testDisk.kind(join(dir, ".local", "client-cache"))).toBeNull();
  await cached.write("evil()");
  const client = await web.get("/assets/client.js");
  expect(client.status).toBe(200);
  expect(await client.text()).not.toContain("evil()");
});

/** Saves a file that can be outside of the workspace. */
async function save(path: string, text: string): Promise<void> {
  await testDisk.makeFolder(dirname(path));
  await testDisk.write(path, text);
}

describe("the code of an extension", () => {
  async function extension() {
    const { root, write, code } = await project();
    const folder = join(root, ".atelier", "extensions", "notes");
    /** Whether somebody has to allow it again after this. */
    const asksAfter = async (change: () => Promise<unknown>) => {
      const before = code().digest;
      await change();
      return code().digest !== before;
    };
    return { root, folder, write, code, asksAfter };
  }

  test("is everything that it imports, also from packages and other folders", async () => {
    const { root, folder, write, code, asksAfter } = await extension();
    const lib = join(root, "lib", "tool.ts");
    await save(lib, 'import "outer";\nexport const tool = 1;');
    const packages = join(root, "node_modules");
    const add = async (name: string, files: Record<string, string>) => {
      const manifest = JSON.stringify({ name, main: "index.js" });
      await save(join(packages, name, "package.json"), manifest);
      for (const [file, text] of Object.entries(files)) {
        await save(join(packages, name, file), text);
      }
    };
    await add("outer", {
      "index.js": 'require("@scope/inner"); require("./" + "part.js");',
      "part.js": "exports.a = 1;",
    });
    await add("@scope/inner", { "index.js": "exports.a = 1;" });
    await add("unused", { "index.js": "exports.a = 1;" });
    await write(
      "label.ts",
      'import "../../../lib/tool.ts";\nexport const label = "";',
    );

    const append = (path: string) => async () =>
      save(path, `${await testDisk.read(path)}\n// changed`);
    for (const path of [
      join(folder, "server.ts"),
      join(folder, "client.tsx"),
      join(folder, "label.ts"),
      lib,
      join(packages, "outer/index.js"),
      // Nobody can see this import, so the whole package counts.
      join(packages, "outer/part.js"),
      join(packages, "@scope/inner/index.js"),
    ]) {
      expect([path, await asksAfter(append(path))]).toEqual([path, true]);
    }
    expect(await asksAfter(append(join(packages, "unused/index.js")))).toBe(
      false,
    );
    expect([...code().files.keys()]).toContain(lib);
  });

  test("is not what Atelier only reads", async () => {
    const { write, asksAfter } = await extension();
    expect(
      await asksAfter(async () => {
        await write("playbook.yaml", "id: notes\nname: Notes\n");
        await write("templates/daily.yaml", "id: daily\n");
        await write("README.md", "# Notes");
      }),
    ).toBe(false);
    // Unless the code imports it.
    await write("label.ts", 'import "./words.txt";\nexport const label = "";');
    await write("words.txt", "one");
    expect(await asksAfter(() => write("words.txt", "two"))).toBe(true);
  });

  test("changes with a file that is new, or that an import finds first now", async () => {
    const { folder, write, asksAfter } = await extension();
    expect(await asksAfter(() => write("more.ts", ""))).toBe(true);
    await write("label.ts", 'import "late";\nexport const label = "";');
    const late = join(folder, "node_modules", "late");
    expect(
      await asksAfter(async () => {
        await save(join(late, "package.json"), '{"name":"late"}');
        await save(join(late, "index.js"), "");
      }),
    ).toBe(true);
  });

  test("is found behind every way to import it", async () => {
    const { root, write, code } = await extension();
    await save(
      join(root, "base.json"),
      '{ "compilerOptions": { "baseUrl": ".", "paths": { "helper": ["lib/base.ts"] } } }',
    );
    await write(
      "tsconfig.json",
      '{ // The short names\n"extends": "../../../base.json", "compilerOptions": { "jsxImportSource": "elements", "paths": { "@/*": ["../../../lib/*"] } } }',
    );
    await write(
      "server.tsx",
      `/** @jsxImportSource views */
import { a } from "@/alias.ts";
import { b } from "helper";
await import("${pathToFileURL(join(root, "lib/address.ts"))}");
export const view = <div>{a}{b}</div>;`,
    );
    const expected = [
      ...["alias", "base", "address"].map((name) => `lib/${name}.ts`),
      "node_modules/views/jsx-runtime.js",
      "node_modules/elements/jsx-runtime.js",
    ].map((path) => join(root, path));
    for (const path of expected) await save(path, "export const x = 1;");
    expect([...code().files.keys()]).toEqual(
      // Another setting can lead to another file.
      expect.arrayContaining([...expected, join(root, "base.json")]),
    );
  });
});

test("a role of an extension that is allowed later keeps what this machine saved for it", async () => {
  const { dir, write, useCases, serve } = await project();
  const role = {
    id: "translator",
    name: "Translator",
    work: "Translations",
    editsProjectFiles: false,
    systemInstructions: "Translate.",
  };
  await write(
    "server.ts",
    `export const playbookBundle = ${JSON.stringify({
      manifest: {
        id: "notes",
        extendsPlaybookId: "hyperagentic",
        name: "Notes",
        description: "",
        version: "1.0.0",
        phases: [],
        templates: [],
      },
      collections: [],
      roles: { roles: [role] },
    })};`,
  );
  // Before an upgrade, the name had no prefix.
  const initiative = await useCases.manageInitiatives.getInitiative();
  const personal = savedFile(dir, ".local", "agents", "personal.json");
  await personal.write(
    JSON.stringify({
      [localNameOf(initiative)]: { translator: { extensionsOn: ["mine.ts"] } },
    }),
  );
  const web = await serve();
  const [waiting] = (await web.extensions()).waiting;
  expect((await web.allow("notes", waiting?.digest)).status).toBe(200);
  expect(await personal.text()).toContain("notes.translator");
});

describe("a controller", () => {
  test("waits for the server before it gets a new key from an extension", async () => {
    const service = Bun.serve({
      port: 0,
      fetch: () => Response.json({ data: [] }),
    });
    cleanups.push(() => service.stop(true));
    const { dir, connect, stopWeb, startWeb, watch, untilLater } =
      await setUpAgents();
    await savedFile(dir, "extensions", "company", "server.js").write(
      `let n = 0;
export const modelKeys = {
  getKey: async () => ({ key: "key-" + ++n, expiresAt: new Date(Date.now() + (n > 1 ? 3_600_000 : 0)).toISOString() }),
};`,
    );
    await allowExtensions(dir);
    await stopWeb();
    await startWeb();
    const store = new Map([
      [
        "models",
        JSON.stringify({ address: service.url.origin, source: "company" }),
      ],
    ]);
    let access: ReturnType<typeof createModelAccesses> | undefined;
    const controller = connect({}, (setup, onChange) => {
      access = createModelAccesses({
        store: {
          get: async (name) => store.get(name) ?? null,
          set: async (name, value) => void store.set(name, value),
          delete: async (name) => void store.delete(name),
        },
        suppliers: createKeySuppliers({
          initiativeId: "a",
          extensions: () => setup.keyExtensions,
          isAllowed: async (code) =>
            (await controller.app.callWhenBack("extensionAllowed", code)) ===
            true,
          disk: testDisk,
        }),
        onChange,
        log: () => {},
      });
      return access;
    });
    const tab = await watch();
    await until("access", () => tab.state().sharedAccess.status === "works");
    await stopWeb();
    // The first key has ended, so this needs a new one.
    let key: string | undefined;
    const asked = access?.keyFor("assistant").then((found) => {
      key = found.key;
    });
    await aMoment();
    expect(key).toBeUndefined();
    expect(access?.problem("assistant")).toBeUndefined();
    await startWeb();
    await untilLater("the new key", () => key);
    await asked;
    expect(key).toMatch(/^key-/);
  });
});
