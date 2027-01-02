import { afterEach, expect, test } from "bun:test";
import { mkdtemp, symlink } from "node:fs/promises";
import { devNull, tmpdir } from "node:os";
import { join } from "node:path";
import { InMemoryEventBus } from "../../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { FilesystemRepository } from "../../src/infrastructure/adapters/persistence/filesystem-repository.ts";
import { captureAtelierCode } from "../../src/infrastructure/shared/code-version.ts";
import { findServer } from "../../src/infrastructure/shared/find-server.ts";
import { serverAddressFile } from "../../src/infrastructure/shared/server.ts";
import { EMBEDDED_PLAYBOOK_BUNDLES } from "../../src/playbooks/index.ts";
import {
  allowExtensions,
  machineFolder,
} from "../support/allowed-extensions.ts";
import { createTestUseCases } from "../support/atelier.ts";
import { deleteFolder } from "../support/delete-folder.ts";
import { startServerOfSam } from "../support/server.ts";
import { canBeStopped, stopProgram } from "../support/stop-program.ts";
import { until } from "../support/turns.ts";

const cleanups: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanups.splice(0).reverse()) await close();
});

async function temporaryFolder() {
  const dir = await mkdtemp(join(tmpdir(), "atelier-server-"));
  cleanups.push(() => deleteFolder(dir));
  return dir;
}

async function prepareServer(workspaceDir: string, playbookId?: string) {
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
    const web = await startServerOfSam({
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

test("runCli tracks a supplied Playbook dependency and its entry script", async () => {
  const dir = await temporaryFolder();
  const entry = join(dir, "run.ts");
  const dependency = join(dir, "playbook.ts");
  const playbook =
    'export const bundle = { manifest: { id: "sample", name: "Sample", description: "", version: "1.0.0", phases: [], templates: [] } };';
  const launch = `
    import { runCli } from ${JSON.stringify(join(import.meta.dir, "../../src/cli.ts"))};
    import { trialMachine } from ${JSON.stringify(join(import.meta.dir, "../../scripts/trial-machine.ts"))};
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
    [process.execPath, "--no-env-file", `--config=${devNull}`, entry],
    { cwd: dir, ...canBeStopped() },
  );
  cleanups.push(async () => {
    child.kill("SIGTERM");
    await child.exited;
  });
  const found = await until(
    "runCli server",
    async () => (await findServer(dir)) ?? undefined,
  );
  expect(found.code.changed).toBe(false);
  const duplicate = Bun.spawn(
    [process.execPath, "--no-env-file", `--config=${devNull}`, entry],
    { cwd: dir, stderr: "pipe", stdout: "ignore" },
  );
  cleanups.push(async () => {
    duplicate.kill("SIGTERM");
    await duplicate.exited;
  });
  await until("duplicate refusal", () => duplicate.exitCode !== null);
  expect(await duplicate.exited).toBe(1);
  expect(await new Response(duplicate.stderr).text()).toContain("already runs");
  expect((await findServer(dir))?.url).toBe(found.url);
  await Bun.write(dependency, `${playbook}\nexport const extra = true;`);
  expect((await findServer(dir))?.code.changed).toBe(true);
  await Bun.write(dependency, playbook);
  expect((await findServer(dir))?.code.changed).toBe(false);
  await Bun.write(entry, `${launch}\nconsole.log("changed");`);
  expect((await findServer(dir))?.code.changed).toBe(true);
  await stopProgram(child, "SIGTERM");
  expect(await child.exited).toBe(0);
  expect(await Bun.file(serverAddressFile(dir)).exists()).toBe(false);
});

test("a server that was opened through a link knows its own extensions", async () => {
  const dir = await temporaryFolder();
  const workspaceDir = join(dir, "link");
  const extension = join(dir, "workspace", "extensions", "linked");
  await Bun.write(
    join(extension, "node_modules", "helper", "index.js"),
    'export const value = "helper";',
  );
  const entry = join(extension, "server.ts");
  const code = 'import "helper";\nexport const operations = [];';
  await Bun.write(entry, code);
  await symlink(join(dir, "workspace"), workspaceDir, "junction");
  const { open } = await prepareServer(workspaceDir);
  await allowExtensions(workspaceDir);
  await open();
  const isChanged = async () => (await findServer(workspaceDir))?.code.changed;
  expect(await isChanged()).toBe(false);
  await Bun.write(entry, `${code}\nexport const more = 1;`);
  expect(await isChanged()).toBe(true);
  await Bun.write(entry, code);
  expect(await isChanged()).toBe(false);
});

test("with --watch, the first Ctrl+C ends the program", async () => {
  const dir = await temporaryFolder();
  const workspaceDir = join(dir, ".atelier");
  await prepareServer(workspaceDir);
  const program = Bun.spawn(
    [
      process.execPath,
      "--no-env-file",
      `--config=${devNull}`,
      "--watch",
      join(import.meta.dir, "../support/test-program.ts"),
      join(dir, "machine"),
      "serve",
      "--port=0",
      `--workspace=${workspaceDir}`,
    ],
    { cwd: dir, ...canBeStopped() },
  );
  cleanups.push(async () => {
    program.kill("SIGKILL");
    await program.exited;
  });
  await until("the server runs", () =>
    Bun.file(serverAddressFile(workspaceDir)).exists(),
  );
  await stopProgram(program);
  const ended = await Promise.race([program.exited, Bun.sleep(10_000)]);
  // On Windows, the process of Bun that watches ends at once, with 58, and ends the server with it.
  // So the address stays there, as after a crash. Without `--watch`, the server cleans up.
  if (process.platform === "win32") {
    expect([0, 58]).toContain(ended ?? -1);
    return;
  }
  expect(ended).toBe(0);
  expect(await Bun.file(serverAddressFile(workspaceDir)).exists()).toBe(false);
}, 60_000);

test("an installation knows its version, and which of its files changed", async () => {
  const folder = await temporaryFolder();
  const source = join(folder, "src/bin.ts");
  await Bun.write(join(folder, "package.json"), '{"version":"1.2.0"}');
  await Bun.write(source, "export const x = 1;");
  await Bun.write(join(folder, "src/bin.test.ts"), "");
  const code = captureAtelierCode(folder);
  expect(code).toMatchObject({ folder, version: "1.2.0" });
  const files = Object.keys(code.files);
  expect(files).toEqual(["src/bin.ts"]);
  expect(code.changed(files)).toBe(false);
  await Bun.write(source, "export const x = 2;");
  expect(code.changed(files)).toBe(true);
  expect(captureAtelierCode(folder).files).not.toEqual(code.files);
});
