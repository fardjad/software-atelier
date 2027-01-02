/** The handoff to recovery happens only once no program from before it can write. */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { InMemoryEventBus } from "../../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { MACHINE } from "../support/allowed-extensions.ts";
import { deleteFolder } from "../support/delete-folder.ts";
import { runHere } from "../support/program.ts";
import { openAsSam } from "../support/signed-in.ts";

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

/** A project whose workspace an earlier version used. */
async function setup() {
  const base = await realpath(
    await mkdtemp(join(tmpdir(), "atelier-cutover-")),
  );
  cleanups.push(() => deleteFolder(base));
  const project = join(base, "project");
  const dir = join(project, ".atelier");
  const useCases = openAsSam(dir, new InMemoryEventBus(), {
    origin: "browser",
  });
  await useCases.manageInitiatives.createInitiative({ title: "A" });
  const marker = join(dir, ".local", "recovery.json");
  // A new workspace has recovery from the start, and one from before has not.
  expect(existsSync(marker)).toBe(true);
  await rm(marker);
  return { base, project, dir, useCases, isActive: () => existsSync(marker) };
}

describe("the handoff", () => {
  test("finds a real process of an earlier version, and stops it only with --stop", async () => {
    const { base, project, isActive } = await setup();
    // It has nothing that a command could ask.
    const earlier = join(base, "program", "src", "cli.ts");
    await mkdir(join(base, "program", "src"), { recursive: true });
    await Bun.write(
      join(base, "program", "package.json"),
      '{"name":"software-atelier","type":"module"}',
    );
    await Bun.write(
      earlier,
      'setInterval(() => {}, 1000);\nconsole.log("running");',
    );
    const web = Bun.spawn([process.execPath, earlier, "serve"], {
      cwd: project,
      stdout: "pipe",
    });
    cleanups.push(async () => {
      web.kill("SIGKILL");
      await web.exited;
    });
    await web.stdout.getReader().read();

    const run = (...args: readonly string[]) =>
      runHere(["recovery", "activate", ...args], {
        cwd: project,
        machine: MACHINE,
      });
    const refused = await run();
    expect(refused.code).toBe(1);
    expect(refused.err).toContain(`${web.pid}  atelier serve`);
    expect([web.exitCode, isActive()]).toEqual([null, false]);

    const done = await run("--stop");
    expect([done.code, done.out]).toEqual([
      0,
      expect.stringContaining("Recovery is active."),
    ]);
    await web.exited;
    expect(isActive()).toBe(true);
  }, 60_000);

  test("finds the standalone program, also in a folder with a space", async () => {
    const { base, project, isActive } = await setup();
    const folder = join(base, "my programs");
    await mkdir(folder);
    // Bun under the name of the program. Its argument is a file here, as `serve` is a command there.
    const program = join(
      folder,
      process.platform === "win32" ? "atelier.exe" : "atelier",
    );
    await copyFile(process.execPath, program);
    await Bun.write(
      join(folder, "serve.ts"),
      'setInterval(() => {}, 1000);\nconsole.log("running");',
    );
    const web = Bun.spawn(
      [program, "serve", "--workspace", join(project, ".atelier")],
      { cwd: folder, stdout: "pipe" },
    );
    cleanups.push(async () => {
      web.kill("SIGKILL");
      await web.exited;
    });
    await web.stdout.getReader().read();
    const refused = await runHere(["recovery", "activate"], {
      cwd: project,
      machine: MACHINE,
    });
    expect(refused.err).toContain(`${web.pid}  atelier serve`);
    expect([refused.code, isActive()]).toEqual([1, false]);
  }, 60_000);
});
