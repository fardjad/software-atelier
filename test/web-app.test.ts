import { afterEach, expect, test } from "bun:test";
import { mkdtemp, realpath, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { FilesystemRepository } from "../src/infrastructure/adapters/persistence/filesystem-repository.ts";
import {
  captureAtelierCode,
  compareWebAppCode,
} from "../src/infrastructure/shared/code-version.ts";
import {
  findWebApp,
  webAppAddressFile,
} from "../src/infrastructure/shared/web-app.ts";
import { bindWebApp } from "../src/infrastructure/web-server/web-app-registration.ts";
import { EMBEDDED_PLAYBOOK_BUNDLES } from "../src/playbooks/index.ts";
import { until } from "./support/agent-harness.ts";
import {
  allowExtensions,
  machineFolder,
} from "./support/allowed-extensions.ts";
import { createTestUseCases } from "./support/atelier.ts";
import { startWebAppOfSam } from "./support/web-app.ts";

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanups.splice(0).reverse()) await close();
});

async function temporaryFolder() {
  const dir = await mkdtemp(join(tmpdir(), "atelier-web-app-"));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function prepareWebApp(workspaceDir: string, playbookId?: string) {
  const events = new InMemoryEventBus();
  const repo = new FilesystemRepository(
    workspaceDir,
    EMBEDDED_PLAYBOOK_BUNDLES,
  );
  const useCases = createTestUseCases(repo, events);
  const initiative = await useCases.manageInitiatives.createInitiative({
    title: "A workspace",
    ...(playbookId ? { playbookId } : {}),
  });
  const open = async () => {
    const web = await startWebAppOfSam({
      workspaceDir,
      events,
      useCases,
      port: 0,
      selfDev: false,
      assetsDir: workspaceDir,
    });
    cleanups.push(web.close);
    return web;
  };
  return { initiative, open };
}

test("tries the next free port only when no port was specified", async () => {
  const bind = (port: number) =>
    Bun.serve({ hostname: "127.0.0.1", port, fetch: () => new Response() });
  const first = bind(0);
  cleanups.push(() => first.stop(true));
  const port = first.port ?? 0;
  expect(() => bindWebApp(port, bind)).toThrow(/in use/i);
  const attempts: number[] = [];
  const second = bindWebApp(
    undefined,
    (next) => {
      attempts.push(next);
      return bind(next);
    },
    port,
  );
  cleanups.push(() => second.stop(true));
  expect(second.port).toBeGreaterThan(port);
  expect(attempts.at(-1)).toBe(second.port);
  expect(attempts.every((next, index) => next === port + index)).toBe(true);
});

test("reserves one web app per workspace and ignores old or copied addresses", async () => {
  const root = await temporaryFolder();
  const workspace = join(root, "workspace");
  const alias = join(root, "alias");
  const copied = join(root, "copied");
  const primary = await prepareWebApp(workspace);
  const other = await prepareWebApp(copied);
  await symlink(workspace, alias, "junction");

  const web = await primary.open();
  expect(await findWebApp(alias)).toMatchObject({
    url: web.server.url.origin,
    workspace: await realpath(workspace),
  });
  await expect(primary.open()).rejects.toThrow(/already runs/);
  const address = await Bun.file(webAppAddressFile(workspace)).text();
  await Bun.write(webAppAddressFile(copied), address);
  expect(await findWebApp(copied)).toBeNull();
  const second = await other.open();
  expect(await findWebApp(copied)).toMatchObject({
    url: second.server.url.origin,
  });

  await web.close();
  expect(await Bun.file(webAppAddressFile(workspace)).exists()).toBe(false);
  await Bun.write(webAppAddressFile(workspace), address);
  expect(await findWebApp(workspace)).toBeNull();
  const restarted = await primary.open();
  expect(await findWebApp(workspace)).toMatchObject({
    url: restarted.server.url.origin,
  });
});

test("reports changes to an extension and its imported package", async () => {
  const dir = await temporaryFolder();
  const extension = join(dir, "extensions", "extension-a");
  const entry = join(extension, "server.js");
  const dependency = join(
    extension,
    "node_modules",
    "example-package",
    "index.js",
  );
  const module = `export function registerRoutes({ router }) {
    router.get("/probe", async (c) => c.json({ value: (await import("example-package")).value }));
  }`;
  await Bun.write(entry, module);
  await Bun.write(
    join(dependency, "../package.json"),
    '{"name":"example-package","main":"index.js"}',
  );
  await Bun.write(dependency, 'export const value = "old";');
  await allowExtensions(dir);
  const { open, initiative } = await prepareWebApp(dir);
  const { server, fetch } = await open();
  const status = async () => (await findWebApp(dir))?.code;
  const caller = captureAtelierCode();
  expect(await status()).toMatchObject({ changed: false });
  await Bun.write(entry, `${module}\nexport const removed = true;`);
  expect(await status()).toMatchObject({ changed: true });
  await Bun.write(entry, module);
  expect(await status()).toMatchObject({ changed: false });
  const result = await fetch(
    `${server.url.origin}/api/initiatives/${initiative.id}/extensions/extension-a/probe`,
  );
  expect(await result.json()).toEqual({ value: "old" });
  await Bun.write(dependency, 'export const value = "new";');
  const changedPackage = await status();
  expect(changedPackage?.changed).toBe(true);
  expect(
    changedPackage && compareWebAppCode(changedPackage, caller).older,
  ).toBe("web-app");
  await Bun.write(dependency, 'export const value = "old";');
  // One that nobody allowed yet is no code of the web app.
  const another = join(dir, "extensions", "another-extension");
  await Bun.write(join(another, "playbook.yaml"), "name: Another");
  expect(await status()).toMatchObject({ changed: false });
  await Bun.write(join(another, "server.js"), "export const operations = [];");
  expect(await status()).toMatchObject({ changed: false });
  await rm(entry);
  expect(await status()).toMatchObject({ changed: true });
});

const BROKEN = "export const value = ;";
const FIXED = 'export const value = "fixed";';

test.each([
  // Where the extension is, what it imports, the file with the mistake, and what it says at first.
  ["a file beside it", "./helper.js", "helper.js", BROKEN],
  ["a file that is not there yet", "./helper.js", "helper.js", undefined],
  ["a file outside its folder", "../../lib/x.js", "../../lib/x.js", BROKEN],
  ["a file that a file imports", "./first.js", "second.js", BROKEN],
  ["a package", "broken-package", "node_modules/broken-package/a.js", BROKEN],
  ["a file that JSX in .js imports", "./view.js", "helper.js", BROKEN],
  ["an import of its own package", "#helper", "helper.js", BROKEN],
  ["its own package by name", "failed-extension", "helper.js", BROKEN],
  [
    "a package that is not installed yet",
    "late-package",
    "node_modules/late-package/index.js",
    undefined,
  ],
])("notices the fix of an extension that failed on %s", async (_, ...rest) => {
  const [specifier, file, before] = rest;
  const dir = await temporaryFolder();
  const extension = join(dir, "extensions", "failed");
  await Bun.write(
    join(extension, "server.js"),
    `import { value } from "${specifier}";\nexport const operations = [value];`,
  );
  await Bun.write(join(extension, "first.js"), 'export * from "./second.js";');
  await Bun.write(
    join(extension, "view.js"),
    'export { value } from "./helper.js";\nexport const view = <div />;',
  );
  await Bun.write(
    join(extension, "package.json"),
    '{"name":"failed-extension","imports":{"#helper":"./helper.js"},"exports":"./helper.js"}',
  );
  if (specifier === "broken-package") {
    await Bun.write(
      join(extension, "node_modules/broken-package/package.json"),
      '{"name":"broken-package","main":"a.js"}',
    );
  }
  const path = join(extension, file);
  if (before !== undefined) await Bun.write(path, before);
  await allowExtensions(dir);
  const { open } = await prepareWebApp(dir);
  await open();
  const changed = async () => (await findWebApp(dir))?.code.changed;
  expect(await changed()).toBe(false);
  if (specifier === "late-package") {
    await Bun.write(
      join(path, "../package.json"),
      '{"name":"late-package","main":"index.js"}',
    );
  }
  await Bun.write(path, FIXED);
  expect(await changed()).toBe(true);
});

test("runCli tracks a supplied Playbook dependency and its entry script", async () => {
  const dir = await temporaryFolder();
  const entry = join(dir, "run.ts");
  const dependency = join(dir, "playbook.ts");
  const playbook =
    'export const bundle = { manifest: { id: "sample", name: "Sample", description: "", version: "1.0.0", phases: [], templates: [] } };';
  const launch = `
    import { runCli } from ${JSON.stringify(join(import.meta.dir, "../src/cli.ts"))};
    import { trialMachine } from ${JSON.stringify(join(import.meta.dir, "../scripts/trial-machine.ts"))};
    import { bundle } from "./playbook.ts";
    await runCli(["serve", "--workspace", ${JSON.stringify(dir)}, "--port", "0"], {
      playbooks: [bundle],
      // Otherwise it would make keys in the account of whoever runs the test, and open their browser.
      machine: trialMachine(${JSON.stringify(machineFolder)}),
    });
  `;
  await Bun.write(dependency, playbook);
  await Bun.write(entry, launch);
  const child = Bun.spawn(
    [process.execPath, "--no-env-file", "--config=/dev/null", entry],
    {
      cwd: dir,
      stdout: "ignore",
      stderr: "inherit",
    },
  );
  cleanups.push(async () => {
    child.kill("SIGTERM");
    await child.exited;
  });
  const found = await until(
    "runCli web app",
    async () => (await findWebApp(dir)) ?? undefined,
  );
  expect(found.code.changed).toBe(false);
  const duplicate = Bun.spawn(
    [process.execPath, "--no-env-file", "--config=/dev/null", entry],
    { cwd: dir, stderr: "pipe", stdout: "ignore" },
  );
  cleanups.push(async () => {
    duplicate.kill("SIGTERM");
    await duplicate.exited;
  });
  await until("duplicate refusal", () => duplicate.exitCode !== null);
  expect(await duplicate.exited).toBe(1);
  expect(await new Response(duplicate.stderr).text()).toContain("already runs");
  expect((await findWebApp(dir))?.url).toBe(found.url);
  await Bun.write(dependency, `${playbook}\nexport const extra = true;`);
  expect((await findWebApp(dir))?.code.changed).toBe(true);
  await Bun.write(dependency, playbook);
  expect((await findWebApp(dir))?.code.changed).toBe(false);
  await Bun.write(entry, `${launch}\nconsole.log("changed");`);
  expect((await findWebApp(dir))?.code.changed).toBe(true);
  child.kill("SIGTERM");
  expect(await child.exited).toBe(0);
  expect(await Bun.file(webAppAddressFile(dir)).exists()).toBe(false);
});

test("an open web app reads the current declarative phases and templates", async () => {
  const dir = await temporaryFolder();
  const manifest = join(dir, "extensions", "meeting-notes", "playbook.yaml");
  const yaml = await Bun.file(
    join(import.meta.dir, "support/example-playbook/playbook.yaml"),
  ).text();
  await Bun.write(manifest, yaml);
  const { initiative, open } = await prepareWebApp(dir, "meeting-notes");
  const { server, fetch } = await open();
  const base = `${server.url.origin}/api/initiatives/${initiative.id}/playbooks/meeting-notes`;
  const read = async (route: string) => {
    const response = await fetch(`${base}/${route}`);
    expect(response.ok).toBe(true);
    return response.json();
  };
  expect(await read("phases")).toMatchObject({
    phases: [{ label: "Prepare" }, { label: "Follow up" }],
  });
  expect(await read("templates")).toMatchObject({
    templates: [{ label: "Topic" }],
  });
  await Bun.write(
    manifest,
    yaml
      .replace("label: Prepare", "label: Get ready")
      .replace("label: Topic", "label: Agenda item"),
  );
  expect(await read("phases")).toMatchObject({
    phases: [{ label: "Get ready" }, { label: "Follow up" }],
  });
  expect(await read("templates")).toMatchObject({
    templates: [{ label: "Agenda item" }],
  });
});

test("distinguishes releases, changed processes, and copies built from different code", async () => {
  const root = await temporaryFolder();
  const install = async (name: string, version: string, content: string) => {
    const folder = join(root, name);
    await Bun.write(join(folder, "package.json"), JSON.stringify({ version }));
    await Bun.write(join(folder, "src/bin.ts"), content);
    return captureAtelierCode(folder);
  };
  const webApp = {
    ...(await install("web-app", "1.2.0", "export const x = 1;")),
    changed: false,
  };
  const caller = await install("caller", "1.2.0", "export const x = 1;");
  const older = await install("old", "1.1.0", "export const x = 1;");
  expect(compareWebAppCode(webApp, older).older).toBe("caller");
  expect(
    compareWebAppCode({ ...webApp, version: older.version }, caller).older,
  ).toBe("web-app");
  expect(compareWebAppCode(webApp, caller).older).toBeNull();
  await Bun.write(join(caller.folder, "src/bin.ts"), "export const x = 2;");
  expect(compareWebAppCode(webApp, caller).older).toBe("caller");
  const otherCopy = captureAtelierCode(caller.folder);
  expect(compareWebAppCode(webApp, otherCopy)).toEqual({
    older: "unknown",
    message: expect.stringContaining(
      `${webApp.folder}) and this command (${caller.folder}`,
    ),
  });
});

test("with --watch, the first Ctrl+C ends the program", async () => {
  const dir = await temporaryFolder();
  const workspaceDir = join(dir, ".atelier");
  await prepareWebApp(workspaceDir);
  const program = Bun.spawn(
    [
      process.execPath,
      "--no-env-file",
      "--config=/dev/null",
      "--watch",
      join(import.meta.dir, "support/test-program.ts"),
      join(dir, "machine"),
      "serve",
      "--port=0",
      `--workspace=${workspaceDir}`,
    ],
    { cwd: dir, stdout: "ignore", stderr: "ignore" },
  );
  cleanups.push(async () => {
    program.kill("SIGKILL");
    await program.exited;
  });
  await until("the web app runs", () =>
    Bun.file(webAppAddressFile(workspaceDir)).exists(),
  );
  program.kill("SIGINT");
  expect(await Promise.race([program.exited, Bun.sleep(10_000)])).toBe(0);
  expect(await Bun.file(webAppAddressFile(workspaceDir)).exists()).toBe(false);
}, 60_000);
