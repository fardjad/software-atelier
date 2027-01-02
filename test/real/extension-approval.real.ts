/**
 * What Bun does with the code of an extension: it runs and builds only what Atelier looked at, and
 * nothing that is different by then. `test/extension-approval.test.ts` has the rules of Atelier.
 */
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
import { pathToFileURL } from "node:url";
import { loadWorkspaceExtensions } from "software-atelier";
import { buildExtensions } from "../../src/infrastructure/adapters/extensions/browser-bundle.ts";
import { extensionAt } from "../../src/infrastructure/adapters/extensions/discover.ts";
import { readExtensionCode } from "../../src/infrastructure/adapters/extensions/extension-code.ts";
import { importAllowed } from "../../src/infrastructure/adapters/extensions/run-allowed-code.ts";
import {
  allowExtensions,
  testConfigFolder,
} from "../support/allowed-extensions.ts";
import { withSlashes } from "../support/paths.ts";
import { playedBuild } from "../support/played-build.ts";

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const clean of cleanups.splice(0).reverse()) await clean();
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
      text
        .replaceAll("RAN", code)
        .replaceAll("file://ROOT", pathToFileURL(root).href)
        .replaceAll("ROOT", withSlashes(root)),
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
    expect(
      found.every((f) => asked.some((a) => withSlashes(a).endsWith(f))),
    ).toBe(true);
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
});

describe("the code of an extension is other code", () => {
  const codeIn = async (path: string) => {
    const { root, read } = await codeWith({ [path]: "export const x = 1;" });
    return { root, file: join(root, path), digest: () => read().digest };
  };

  test("if a link leads elsewhere, or the file there changed", async () => {
    const { root, digest } = await codeIn("ext/server.ts");
    const [server, other] = ["ext/server.ts", "other.ts"].map((p) =>
      join(root, p),
    ) as [string, string];
    await Bun.write(other, "export const x = 1;");
    await rm(server);
    await symlink(other, server);
    const before = digest();
    await Bun.write(other, "export const x = 2;");
    const changed = digest();
    await Bun.write(join(root, "third.ts"), "export const x = 2;");
    await rm(server);
    await symlink(join(root, "third.ts"), server);
    expect(new Set([before, changed, digest()]).size).toBe(3);
  });

  test("if a link leads to another file that was already part of it", async () => {
    // Bun remembers where a link leads, so these are two folders and not one that changes.
    const digestFor = async (target: string) => {
      const { root, read } = await codeWith({
        "ext/server.ts": 'import "./link.ts";',
        "ext/one.ts": "export const x = 1;",
        "ext/two.ts": "export const x = 2;",
      });
      await symlink(join(root, "ext", target), join(root, "ext/link.ts"));
      return read().digest;
    };
    const one = await digestFor("one.ts");
    expect(await digestFor("one.ts")).toBe(one);
    expect(await digestFor("two.ts")).not.toBe(one);
  });

  test("if a file changed, and has the same size and time as before", async () => {
    const { file, digest } = await codeIn("ext/server.ts");
    const at = new Date("2026-01-01");
    await utimes(file, at, at);
    const before = digest();
    await Bun.write(file, "export const x = 2;");
    await utimes(file, at, at);
    expect(digest()).not.toBe(before);
  });
});

describe("browser code", () => {
  /** A workspace with an extension that only has code for the browser. */
  async function browserCode(files: Readonly<Record<string, string>>) {
    const root = await realpath(
      await mkdtemp(join(tmpdir(), "atelier-browser-")),
    );
    cleanups.push(() => rm(root, { recursive: true, force: true }));
    const write = (path: string, text: string) =>
      Bun.write(join(root, "extensions/notes", path), text);
    for (const [path, text] of Object.entries(files)) {
      await write(path, text.replaceAll("ROOT", root));
    }
    return { root, write };
  }

  test("runs nothing on the machine while it is built", async () => {
    const macro = 'import { x } from "./macro.ts" with { type: "macro" };';
    const { root, write } = await browserCode({
      "macro.ts":
        'import { writeFileSync } from "node:fs"; export const x = () => { writeFileSync("ROOT/ran", ""); return 1; };',
      "notes.txt": `${macro} x();`,
    });
    for (const client of [
      `${macro}\nif (process.env.NODE_ENV === "production") console.log(x());`,
      // Any file can be code, if the import says so.
      'import "./notes.txt" with { type: "ts" };',
    ]) {
      await write("client.tsx", `${client}\nexport default { views: [] };`);
      const approvals = await allowExtensions(root);
      for (const production of [true, false]) {
        const options = { workspaceDir: root, clientJs: "", approvals };
        await expect(
          buildExtensions({ ...options, production }),
        ).rejects.toThrow("macro");
      }
    }
    expect(existsSync(join(root, "ran"))).toBe(false);
  });

  test("has no file that only a browser gets and nobody was asked about", async () => {
    const { root } = await browserCode({
      "client.tsx": 'import "chart"; export default {};',
      ...packageAt("chart", 'import "small";', { browser: { small: "large" } }),
      ...packageAt("small", ""),
      ...packageAt("large", ""),
    });
    const approvals = await allowExtensions(root);
    await expect(
      buildExtensions({ workspaceDir: root, clientJs: "", approvals }),
    ).rejects.toThrow("nobody was asked about this file");
  });

  test("cannot be built by Bun if the build that other tests play fails", async () => {
    const { root, write } = await browserCode({ "there.ts": "export {};" });
    for (const [text, works] of [
      ['import "./there.ts"; import "react"; export default {};', true],
      ['import "./nowhere.ts"; export default {};', false],
      ['import "nowhere"; export default {};', false],
      ["export default {{{", false],
    ] as const) {
      await write("client.tsx", text);
      const approvals = await allowExtensions(root);
      for (const build of [undefined, playedBuild]) {
        const result = await buildExtensions({
          workspaceDir: root,
          clientJs: "",
          approvals: { ...approvals, build },
        }).then(
          () => true,
          () => false,
        );
        expect([text, build?.name, result]).toEqual([text, build?.name, works]);
      }
    }
  });

  test("is built from what was checked, and not from what is there later", async () => {
    const { root, write } = await browserCode({
      "client.tsx": "export default { views: [] };",
    });
    const real = await allowExtensions(root);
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
      buildExtensions({ workspaceDir: root, clientJs: "", approvals }),
    ).rejects.toThrow("changed after Atelier looked at it");
  });
});

test("a program that hosts the server gets only what the account allows", async () => {
  const root = await mkdtemp(join(tmpdir(), "atelier-host-"));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  await Bun.write(
    join(root, "extensions/notes/server.ts"),
    'throw new Error("It ran.");',
  );
  const said: string[] = [];
  const found = await loadWorkspaceExtensions(root, (_name, error) =>
    said.push((error as Error).message),
  );
  expect(found).toEqual([]);
  expect(said).toEqual([expect.stringContaining("It is new")]);
});

test("an extension gets the packages of Atelier also if they are installed beside it", async () => {
  // As `bun add -g` does it.
  const root = await realpath(await mkdtemp(join(tmpdir(), "atelier-global-")));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  const repo = join(import.meta.dir, "../..");
  const modules = join(root, "node_modules");
  const own = join(modules, "software-atelier");
  await cp(join(repo, "src"), join(own, "src"), { recursive: true });
  await cp(join(repo, "package.json"), join(own, "package.json"));
  const icons = "lucide-react";
  await Bun.write(
    join(modules, icons, "package.json"),
    JSON.stringify({ name: icons, main: "index.js", type: "module" }),
  );
  await Bun.write(
    join(modules, icons, "index.js"),
    'export const Star = () => "star-from-beside";',
  );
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
    const approvals = extensionApprovals(workspaceDir, { configFolder: ${JSON.stringify(testConfigFolder)} });
    const built = await buildExtensions({ workspaceDir, clientJs: "", approvals });
    process.stdout.write(built.js);`;
  const { stdout, stderr, exitCode } = Bun.spawnSync(
    [process.execPath, "-e", build],
    { cwd: root },
  );
  expect([exitCode, stderr.toString()]).toEqual([0, ""]);
  expect(stdout.toString()).toContain("star-from-beside");
}, 30_000);
