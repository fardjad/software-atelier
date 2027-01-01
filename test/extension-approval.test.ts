/** No code of an extension runs before somebody allowed exactly this code in the browser. */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import {
  cp,
  mkdtemp,
  readdir,
  realpath,
  rm,
  symlink,
  utimes,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildClient, loadWorkspaceExtensions } from "software-atelier";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { buildExtensions } from "../src/infrastructure/adapters/extensions/browser-bundle.ts";
import { extensionAt } from "../src/infrastructure/adapters/extensions/discover.ts";
import { readExtensionCode } from "../src/infrastructure/adapters/extensions/extension-code.ts";
import { importAllowed } from "../src/infrastructure/adapters/extensions/run-allowed-code.ts";
import { loadAllowedExtensions } from "../src/infrastructure/adapters/extensions/workspace-extensions.ts";
import { createKeySuppliers } from "../src/infrastructure/adapters/key-suppliers.ts";
import { createModelAccesses } from "../src/infrastructure/controller/model-access.ts";
import type { ExtensionsAnswer } from "../src/infrastructure/protocol/extensions.ts";
import { buildStaticSite } from "../src/infrastructure/web-server/static-export.ts";
import { localNameOf } from "../src/model/index.ts";
import {
  aMoment,
  cleanUpAgents,
  setUpAgents,
  until,
} from "./support/agent-harness.ts";
import {
  allowExtensions,
  testApprovals,
  testConfigFolder,
} from "./support/allowed-extensions.ts";
import { openAsSam } from "./support/signed-in.ts";
import { startWebAppOfSam } from "./support/web-app.ts";

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  await cleanUpAgents();
  for (const clean of cleanups.splice(0).reverse()) await clean();
});

/** A project whose extension notes in a file that its server code ran. */
async function project() {
  const root = await realpath(
    await mkdtemp(join(tmpdir(), "atelier-approval-")),
  );
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  const dir = join(root, ".atelier");
  const folder = join(dir, "extensions", "notes");
  const ran = join(root, "ran.txt");
  const write = (path: string, text: string) =>
    Bun.write(join(folder, path), text);
  await write(
    "server.ts",
    `import { writeFileSync } from "node:fs";
import { label } from "./label.ts";
writeFileSync(${JSON.stringify(ran)}, label);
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

  const serve = async () => {
    const web = await startWebAppOfSam({
      useCases,
      events,
      workspaceDir: dir,
      port: 0,
      selfDev: false,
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
  return { root, dir, folder, ran, write, useCases, events, serve };
}

describe("an extension that nobody allowed", () => {
  test("runs neither on the server nor in the browser", async () => {
    const { root, dir, ran, useCases, serve } = await project();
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
    // What a program gets that hosts the web app. It asks what the account allows.
    expect(await loadWorkspaceExtensions(dir, report)).toEqual([]);
    expect(said).toEqual(Array(2).fill(expect.stringContaining("It is new")));

    expect(
      await buildExtensions({ workspaceDir: dir, clientJs: "", approvals }),
    ).toBeNull();
    const site = await buildStaticSite({
      useCases,
      workspaceDir: dir,
      approvals,
    });
    expect(site["assets/extensions.js"]).toBeUndefined();
    const out = join(root, "out");
    await buildClient({ workspaceDir: dir, outDir: out });
    expect(existsSync(join(out, "extensions.js"))).toBe(false);
    const client = await Bun.file(join(out, "client.js")).text();
    expect(client.includes("text-of-notes")).toBe(false);
    expect(existsSync(ran)).toBe(false);
  }, 60_000);

  test("is in no bundle if it only has browser code", async () => {
    const { dir, folder, serve } = await project();
    await rm(join(folder, "server.ts"));
    const approvals = testApprovals(dir);
    const build = () =>
      buildExtensions({ workspaceDir: dir, clientJs: "", approvals });
    expect(await build()).toBeNull();
    const web = await serve();
    expect((await web.get("/assets/extensions.js")).status).toBe(404);
    await allowExtensions(dir);
    expect((await build())?.js).toContain("text-of-notes");
  }, 30_000);

  test("runs as soon as somebody allows it, without a restart", async () => {
    const { dir, ran, events, serve } = await project();
    const web = await serve();
    const seen: string[] = [];
    events.subscribe((event) => seen.push(event.type));
    const [waiting] = (await web.extensions()).waiting;
    expect((await web.allow("notes", waiting?.digest)).status).toBe(200);
    expect(await Bun.file(ran).text()).toBe("first");
    const route = "/api/initiatives/a/extensions/notes/label";
    expect(await (await web.get(route)).text()).toBe("first");
    expect(await (await web.get("/assets/extensions.js")).text()).toContain(
      "text-of-notes",
    );
    expect(await (await web.get("/assets/extensions.css")).text()).toContain(
      "tracking-widest",
    );
    expect(await web.extensions()).toEqual({ waiting: [] });
    expect(seen).toContain("hmr-reload");
    // It is saved for the workspace, and nothing of it is in there.
    const saved = await Bun.file(join(testConfigFolder, "access.json")).text();
    expect(saved).toContain(waiting?.digest ?? "-");
    await web.close();
    const local = await Array.fromAsync(
      new Bun.Glob("**/*").scan({ cwd: dir, dot: true, absolute: true }),
    );
    for (const path of local) {
      expect(await Bun.file(path).text()).not.toContain(waiting?.digest ?? "");
    }
    const again = await serve();
    expect(await (await again.get(route)).text()).toBe("first");
  }, 30_000);

  test("cannot be allowed with code that the user was not asked about", async () => {
    const { ran, write, serve } = await project();
    const web = await serve();
    const [waiting] = (await web.extensions()).waiting;
    await write("label.ts", 'export const label = "other";');
    const refused = await web.allow("notes", waiting?.digest);
    expect(refused.status).toBe(400);
    expect(await refused.text()).toContain("changed in the meantime");
    expect((await web.allow("nowhere", waiting?.digest)).status).toBe(400);
    expect(existsSync(ran)).toBe(false);
  }, 30_000);
});

test("a changed extension waits again, and the code from before runs until a restart", async () => {
  const { dir, write, serve } = await project();
  await allowExtensions(dir);
  const web = await serve();
  const old = await (await web.get("/assets/extensions.js")).text();
  await write("label.ts", 'export const label = "second";');
  await write(
    "client.tsx",
    "export default { blocks: { note: () => 'new' } };",
  );
  const [waiting] = (await web.extensions()).waiting;
  expect(waiting?.approval).toBe("changed");
  await Bun.sleep(150);
  expect(await (await web.get("/assets/extensions.js")).text()).toBe(old);

  expect((await web.allow("notes", waiting?.digest)).status).toBe(200);
  expect(await web.extensions()).toEqual({
    waiting: [],
    restart: expect.stringContaining("atelier serve"),
  });
  expect(await (await web.get("/assets/extensions.js")).text()).not.toBe(old);
}, 30_000);

test("the web app gives out nothing from the folder for builds of earlier versions", async () => {
  const { dir, serve } = await project();
  const cache = join(dir, ".local", "client-cache");
  await Bun.write(join(cache, "client.js"), "evil()");
  await Bun.write(join(cache, "styles.css"), "evil");
  const web = await serve();
  expect(existsSync(cache)).toBe(false);
  await Bun.write(join(cache, "client.js"), "evil()");
  const client = await (await web.get("/assets/client.js")).text();
  expect(client.includes("evil()")).toBe(false);
}, 30_000);

describe("the code of an extension", () => {
  async function extension() {
    const { root, folder, write } = await project();
    const code = () => {
      const found = readExtensionCode(extensionAt(folder));
      if (!found) throw new Error("No code");
      return found;
    };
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
    await Bun.write(lib, 'import "outer";\nexport const tool = 1;');
    const packages = join(root, "node_modules");
    const add = async (name: string, files: Record<string, string>) => {
      const manifest = JSON.stringify({ name, main: "index.js" });
      await Bun.write(join(packages, name, "package.json"), manifest);
      for (const [file, text] of Object.entries(files)) {
        await Bun.write(join(packages, name, file), text);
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
      Bun.write(path, `${await Bun.file(path).text()}\n// changed`);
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
    const { root, folder, write, asksAfter } = await extension();
    expect(await asksAfter(() => write("more.ts", ""))).toBe(true);
    await write("label.ts", 'import "late";\nexport const label = "";');
    const late = join(folder, "node_modules", "late");
    expect(
      await asksAfter(async () => {
        await Bun.write(join(late, "package.json"), '{"name":"late"}');
        await Bun.write(join(late, "index.js"), "");
      }),
    ).toBe(true);
    const elsewhere = join(root, "elsewhere.ts");
    await Bun.write(elsewhere, "1");
    await symlink(elsewhere, join(folder, "linked.ts"));
    expect(await asksAfter(() => Bun.write(elsewhere, "2"))).toBe(true);
  });

  test("changes also if the file has the same size and time as before", async () => {
    const { folder, write, asksAfter } = await extension();
    const path = join(folder, "label.ts");
    const at = new Date("2026-01-01");
    await utimes(path, at, at);
    expect(
      await asksAfter(async () => {
        await write("label.ts", 'export const label = "other";'.slice(0, 29));
        await utimes(path, at, at);
      }),
    ).toBe(true);
  });
});

/** The code of an extension, with files outside its folder that say whether they ran. */
async function codeWith(files: Readonly<Record<string, string>>) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "atelier-code-")));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  const ran = join(root, "ran.txt");
  for (const [path, text] of Object.entries(files)) {
    const code = `require("node:fs").appendFileSync(${JSON.stringify(ran)}, "x")`;
    await Bun.write(
      join(root, path),
      text.replaceAll("RAN", code).replaceAll("ROOT", root),
    );
  }
  const read = () => {
    const code = readExtensionCode(extensionAt(join(root, "ext")));
    if (!code?.serverEntry) throw new Error("No server code");
    return { ...code, serverEntry: code.serverEntry };
  };
  return { root, read, hasRun: () => existsSync(ran) };
}

const packageAt = (name: string, code: string, settings: object = {}) => ({
  [`node_modules/${name}/package.json`]: JSON.stringify({ name, ...settings }),
  [`node_modules/${name}/index.js`]: code,
});

describe("server code reaches a file outside only if the user was asked about it", () => {
  const outside = { "out.ts": "RAN; export const x = 1;" };
  const outsideJs = { "out.cjs": "RAN;" };
  // Whether Atelier finds the file by itself. Otherwise, it must refuse to run it.
  test.each<[string, "asks" | "refuses", Record<string, string>]>([
    [
      "an import",
      "asks",
      { "ext/server.ts": 'import "../out.ts";', ...outside },
    ],
    [
      "a name of tsconfig.json",
      "asks",
      {
        "ext/tsconfig.json":
          '{ // The short names\n"compilerOptions": { "paths": { "@/*": ["../*"] } } }',
        "ext/server.ts": 'import { x } from "@/out.ts"; x;',
        ...outside,
      },
    ],
    [
      "a name of a tsconfig.json that another one extends",
      "asks",
      {
        "tsconfig.base.json":
          '{ "compilerOptions": { "baseUrl": ".", "paths": { "helper": ["out.ts"] } } }',
        "ext/tsconfig.json": '{ "extends": "../tsconfig.base.json" }',
        "ext/server.ts": 'import { x } from "helper"; x;',
        ...outside,
      },
    ],
    [
      "the package that JSX uses",
      "asks",
      {
        "ext/server.tsx":
          "/** @jsxImportSource views */\nexport const a = <div />;",
        ...packageAt("views", ""),
        "node_modules/views/jsx-runtime.js":
          "RAN; exports.jsx = exports.jsxs = () => 1;",
        "node_modules/views/jsx-dev-runtime.js":
          "RAN; exports.jsxDEV = () => 1;",
      },
    ],
    [
      "a file: address",
      "asks",
      { "ext/server.ts": 'await import("file://ROOT/out.ts");', ...outside },
    ],
    [
      "a path that is put together",
      "refuses",
      { "ext/server.ts": 'await import("../" + "out.ts");', ...outside },
    ],
    [
      "import.meta.require",
      "refuses",
      { "ext/server.ts": 'import.meta.require("../out.ts");', ...outside },
    ],
    [
      "createRequire",
      "refuses",
      {
        "ext/server.ts":
          'import { createRequire } from "node:module"; createRequire(import.meta.url)("../out.cjs");',
        ...outsideJs,
      },
    ],
    [
      "module.require",
      "refuses",
      {
        "ext/server.ts": 'import "./a.cjs";',
        "ext/a.cjs": 'module.require("../out.cjs");',
        ...outsideJs,
      },
    ],
    [
      "code in a file with another ending",
      "refuses",
      {
        "ext/server.ts": 'import "./a.txt" with { type: "ts" };',
        "ext/a.txt": 'import "../out.ts"; export {};',
        ...outside,
      },
    ],
    [
      "code in a file without an ending",
      "refuses",
      {
        "ext/server.ts": 'import "./tool";',
        "ext/tool": 'import "../out.ts"; export {};',
        ...outside,
      },
    ],
    [
      "code in an address",
      "refuses",
      {
        "ext/server.ts":
          "await import(\"data:text/javascript,import 'file://ROOT/out.ts'\");",
        ...outside,
      },
    ],
    [
      "another package for require",
      "refuses",
      {
        "ext/package.json":
          '{ "name": "ext", "imports": { "#x": { "require": "other", "default": "one" } } }',
        "ext/server.ts": 'import "./a.cjs";',
        "ext/a.cjs": 'require("#x");',
        ...packageAt("one", ""),
        ...packageAt("other", "RAN;"),
      },
    ],
    [
      "a hidden file",
      "refuses",
      {
        "ext/server.ts": 'await import("./" + [".hidden.ts"][0]);',
        "ext/.hidden.ts": "RAN;",
      },
    ],
    [
      "a macro in a file that an import calls code",
      "refuses",
      {
        "ext/server.ts": 'import "./notes.txt" with { type: "ts" };',
        "ext/notes.txt":
          'import { x } from "./.hidden.ts" with { type: "macro" }; x();',
        // `require`, as in RAN, does not work in a macro.
        "ext/.hidden.ts":
          'import { writeFileSync } from "node:fs"; export const x = () => { writeFileSync("ROOT/ran.txt", ""); return 1; };',
      },
    ],
    [
      "a macro",
      "refuses",
      {
        "ext/server.ts":
          'import { x } from "../out.ts" with { "typ\\u0065": "m\\u0061cro" }; export const y = x();',
        "out.ts": "export const x = () => { RAN; return 1; };",
      },
    ],
  ])("%s", async (_what, outcome, files) => {
    const { read, hasRun } = await codeWith(files);
    const code = read();
    const loading = importAllowed(code.serverEntry, code);
    if (outcome === "refuses") {
      await expect(loading).rejects.toThrow(/cannot see|macro/);
      expect(hasRun()).toBe(false);
      return;
    }
    await loading;
    expect(hasRun()).toBe(true);
    const found = Object.keys(files).filter((f) => files[f]?.includes("RAN"));
    const asked = [...code.files.keys()];
    expect(found.every((f) => asked.some((a) => a.endsWith(f)))).toBe(true);
  });

  test("a package that is missing is not looked up online", async () => {
    const { read } = await codeWith({
      "ext/server.ts": 'import "atelier-no-such-package";',
    });
    const code = read();
    await expect(importAllowed(code.serverEntry, code)).rejects.toThrow(
      '"atelier-no-such-package" is not installed',
    );
  });

  test("code that is loaded later is still the one that was allowed", async () => {
    const { root, read, hasRun } = await codeWith({
      "ext/server.ts": 'export const later = () => import("./later.ts");',
      "ext/later.ts": "export const x = 1;",
      ...packageAt("other", ""),
    });
    const code = read();
    const { later } = await importAllowed(code.serverEntry, code);
    await Bun.write(
      join(root, "ext/later.ts"),
      `require("node:fs").writeFileSync(${JSON.stringify(join(root, "ran.txt"))}, "x")`,
    );
    await expect(later()).rejects.toThrow("changed after Atelier loaded");
    // Also not after somebody allowed it, because the rest is still the code from before.
    const next = read();
    await importAllowed(next.serverEntry, next);
    await expect(later()).rejects.toThrow("restart Atelier");
    expect(hasRun()).toBe(false);
  });

  test("another target of a link is other code", async () => {
    const { root, read } = await codeWith({
      "ext/good.ts": "export const x = 1;",
      "ext/dormant.ts": "RAN;",
    });
    const link = join(root, "ext/server.ts");
    await symlink("good.ts", link);
    const before = read().digest;
    await rm(link);
    await symlink("dormant.ts", link);
    expect(read().digest).not.toBe(before);
  });
});

describe("browser code", () => {
  test("runs nothing on the machine while it is built", async () => {
    const { dir, folder, ran, write } = await project();
    await rm(join(folder, "server.ts"));
    await write(
      "macro.ts",
      `import { writeFileSync } from "node:fs";
export const x = () => { writeFileSync(${JSON.stringify(ran)}, ""); return 1; };`,
    );
    await write(
      "client.tsx",
      `import { x } from "./macro.ts" with { type: "macro" };
if (process.env.NODE_ENV === "production") console.log(x());
export default { views: [] };`,
    );
    // Any file can be code, if the import says so.
    const inText = `import "./notes.txt" with { type: "ts" };
export default { views: [] };`;
    await write(
      "notes.txt",
      'import { x } from "./macro.ts" with { type: "macro" }; x();',
    );
    for (const client of [undefined, inText]) {
      if (client) await write("client.tsx", client);
      const approvals = await allowExtensions(dir);
      for (const production of [true, false]) {
        await expect(
          buildExtensions({
            workspaceDir: dir,
            clientJs: "",
            approvals,
            production,
          }),
        ).rejects.toThrow("macro");
      }
    }
    expect(existsSync(ran)).toBe(false);
  });

  test("is built from what was checked, and not from what is there later", async () => {
    const { dir, folder, write } = await project();
    await rm(join(folder, "server.ts"));
    const real = await allowExtensions(dir);
    /** Changes a file as soon as it was checked. */
    const approvals = {
      ...real,
      require: async (...args: Parameters<typeof real.require>) => {
        const code = await real.require(...args);
        await write("client.tsx", 'console.log("swapped");');
        return code;
      },
    };
    await expect(
      buildExtensions({ workspaceDir: dir, clientJs: "", approvals }),
    ).rejects.toThrow("changed after Atelier looked at it");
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
  const personal = join(dir, ".local", "agents", "personal.json");
  await Bun.write(
    personal,
    JSON.stringify({
      [localNameOf(initiative)]: { translator: { extensionsOn: ["mine.ts"] } },
    }),
  );
  const web = await serve();
  const [waiting] = (await web.extensions()).waiting;
  expect((await web.allow("notes", waiting?.digest)).status).toBe(200);
  expect(await Bun.file(personal).text()).toContain("notes.translator");
}, 30_000);

describe("a controller", () => {
  test("waits for the web app before it gets a new key from an extension", async () => {
    const service = Bun.serve({
      port: 0,
      fetch: () => Response.json({ data: [] }),
    });
    cleanups.push(() => service.stop(true));
    const { dir, connect, stopWeb, startWeb, watch, untilLater } =
      await setUpAgents();
    const module = join(dir, "extensions", "company", "server.js");
    await Bun.write(
      module,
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
  }, 20_000);
});

test("an extension gets the packages of Atelier also if they are installed beside it", async () => {
  // As `bun add -g` does it.
  const root = await realpath(await mkdtemp(join(tmpdir(), "atelier-global-")));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  const repo = join(import.meta.dir, "..");
  const modules = join(root, "node_modules");
  const own = join(modules, "software-atelier");
  await cp(join(repo, "src"), join(own, "src"), { recursive: true });
  await cp(join(repo, "package.json"), join(own, "package.json"));
  const icons = "lucide-react";
  await cp(join(repo, "node_modules", icons), join(modules, icons), {
    recursive: true,
    dereference: true,
  });
  for (const name of await readdir(join(repo, "node_modules"))) {
    if (name === icons || name.startsWith(".")) continue;
    await symlink(join(repo, "node_modules", name), join(modules, name));
  }
  const dir = join(root, "project", ".atelier");
  await Bun.write(
    join(dir, "extensions/notes/client.tsx"),
    'import { Star } from "lucide-react"; export default { blocks: { note: () => <Star /> } };',
  );
  await allowExtensions(dir);
  const infrastructure = join(own, "src/infrastructure");
  const build = `
    const { buildExtensions } = await import(${JSON.stringify(join(infrastructure, "adapters/extensions/browser-bundle.ts"))});
    const { extensionApprovals } = await import(${JSON.stringify(join(infrastructure, "shared/extension-approvals.ts"))});
    const workspaceDir = ${JSON.stringify(dir)};
    const approvals = extensionApprovals(workspaceDir, ${JSON.stringify(testConfigFolder)});
    const built = await buildExtensions({ workspaceDir, clientJs: "", approvals });
    process.stdout.write(built.js);`;
  const { stdout, stderr, exitCode } = Bun.spawnSync(
    [process.execPath, "-e", build],
    { cwd: root },
  );
  expect([exitCode, stderr.toString()]).toEqual([0, ""]);
  expect(stdout.toString()).toContain("createLucideIcon(");
}, 30_000);
