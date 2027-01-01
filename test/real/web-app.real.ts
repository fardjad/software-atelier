import { afterEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { InMemoryEventBus } from "../../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { FilesystemRepository } from "../../src/infrastructure/adapters/persistence/filesystem-repository.ts";
import { captureAtelierCode } from "../../src/infrastructure/shared/code-version.ts";
import { findWebApp } from "../../src/infrastructure/shared/find-web-app.ts";
import { webAppAddressFile } from "../../src/infrastructure/shared/web-app.ts";
import { EMBEDDED_PLAYBOOK_BUNDLES } from "../../src/playbooks/index.ts";
import { machineFolder } from "../support/allowed-extensions.ts";
import { createTestUseCases } from "../support/atelier.ts";
import { until } from "../support/turns.ts";
import { startWebAppOfSam } from "../support/web-app.ts";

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
      join(import.meta.dir, "../support/test-program.ts"),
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
