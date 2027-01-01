/** `atelier drift --without-web-app`, for the copy that somebody makes before an upgrade. */
import { afterEach, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { cp, mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { trialMachine } from "../scripts/trial-machine.ts";
import { ensureWorkspaceKey } from "../src/infrastructure/adapters/access/workspace-id.ts";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { discoverWorkspaceExtensions } from "../src/infrastructure/adapters/extensions/discover.ts";
import { FilesystemRepository } from "../src/infrastructure/adapters/persistence/filesystem-repository.ts";
import { extensionApprovals } from "../src/infrastructure/shared/extension-approvals.ts";
import { EMBEDDED_PLAYBOOK_BUNDLES } from "../src/playbooks/index.ts";
import { createTestUseCases } from "./support/atelier.ts";

const PROGRAM = join(import.meta.dir, "support/login-program.ts");
const AS_NOBODY = ["unshare", "--user", "--map-user=12345"];
const canBeNobody =
  process.platform === "linux" &&
  Bun.which("unshare") !== null &&
  Bun.spawnSync([...AS_NOBODY, "true"]).success;

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

async function driftedWorkspace() {
  const base = await realpath(
    await mkdtemp(join(tmpdir(), "atelier-drift-test-")),
  );
  cleanups.push(() => rm(base, { recursive: true, force: true }));
  const dir = join(base, "project", ".atelier");
  const useCases = createTestUseCases(
    new FilesystemRepository(dir, EMBEDDED_PLAYBOOK_BUNDLES),
    new InMemoryEventBus(),
  );
  await useCases.manageInitiatives.createInitiative({ title: "Shop" });
  const save = (slug: string, body: string, dependsOn: string[] = []) =>
    useCases.savePage.upsertPage({
      slug,
      phase: "discuss",
      title: slug,
      summary: "",
      body,
      dependsOn,
    });
  await save("goals", "One");
  await save("design", "Two", ["goals"]);
  await useCases.reconcile.markArtifactsReconciled();
  await save("goals", "Changed");
  const copy = join(base, "copy", ".atelier");
  const makeCopy = async () => {
    await mkdir(join(base, "copy"), { recursive: true });
    await cp(dir, copy, { recursive: true });
    // As for a commit, for which the user adds the data of this machine.
    await rm(join(copy, ".local", "workspace-id"), { force: true });
  };
  return { base, dir, copy, makeCopy, machine: join(base, "machine") };
}

async function run(command: readonly string[], env: object = {}) {
  const child = Bun.spawn([...command], {
    stdout: "pipe",
    stderr: "pipe",
    env: { PATH: process.env.PATH ?? "", ...env },
  });
  const [out, err, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { out, err, code };
}
const listDrift = (machine: string, dir: string) =>
  run([
    ...[process.execPath, PROGRAM, "missing", machine],
    ...["drift", "--without-web-app", "--initiative", "shop"],
    ...["--workspace", dir],
  ]);

test("lists the drift with no web app and no login", async () => {
  const { copy, makeCopy, machine } = await driftedWorkspace();
  await makeCopy();
  const { out, err, code } = await listDrift(machine, copy);
  expect([code, err]).toEqual([0, ""]);
  expect(out).toContain("page:design");
  expect(existsSync(machine)).toBe(false);
}, 30_000);

test("runs an extension only if somebody allowed the same code on this machine", async () => {
  const { base, dir, copy, makeCopy, machine } = await driftedWorkspace();
  const ran = join(base, "ran");
  await Bun.write(
    join(dir, "extensions", "notes", "server.ts"),
    `require("node:fs").writeFileSync(${JSON.stringify(ran)}, "");\nexport const operations = [];`,
  );
  await makeCopy();
  const before = await listDrift(machine, copy);
  expect(before.code).toBe(0);
  expect(before.err).toContain("notes");
  expect(existsSync(ran)).toBe(false);

  await ensureWorkspaceKey(dir);
  const approvals = extensionApprovals(dir, trialMachine(machine).configFolder);
  const [extension] = discoverWorkspaceExtensions(dir).entries;
  const found = extension && (await approvals.of(extension));
  await approvals.allow("key-of-nobody", "notes", found?.code.digest ?? "");
  const after = await listDrift(machine, copy);
  expect([after.code, after.err]).toEqual([0, ""]);
  expect(after.out).toContain("page:design");
  expect(existsSync(ran)).toBe(true);

  await rm(ran);
  await Bun.write(join(copy, "extensions", "notes", "server.ts"), "export {};");
  expect((await listDrift(machine, copy)).err).toContain("notes");
  expect(existsSync(ran)).toBe(false);
}, 60_000);

test.if(canBeNobody)(
  "works without an account, and so do `serve --export` and `init`",
  async () => {
    const { base, dir } = await driftedWorkspace();
    const program = `
      const { startCli } = await import(${JSON.stringify(join(import.meta.dir, "../src/cli.ts"))});
      const { EMBEDDED_PLAYBOOK_BUNDLES } = await import(${JSON.stringify(join(import.meta.dir, "../src/playbooks/index.ts"))});
      await startCli(JSON.parse(process.env.ARGS), { playbooks: EMBEDDED_PLAYBOOK_BUNDLES });`;
    const home = join(base, "home");
    await mkdir(home);
    const asNobody = async (...args: readonly string[]) => {
      const { code, err } = await run(
        [...AS_NOBODY, process.execPath, "-e", program],
        { HOME: home, ARGS: JSON.stringify(args) },
      );
      return { code, err };
    };
    const works = async (...args: readonly string[]) =>
      expect(await asNobody(...args)).toEqual({ code: 0, err: "" });
    await works("drift", "--without-web-app", "--workspace", dir);
    await works(
      ...["serve", "--export", join(base, "site"), "--workspace", dir],
    );
    expect(existsSync(join(base, "site", "index.html"))).toBe(true);
    const created = join(base, "new", ".atelier");
    await works("init", "--title", "New", "--workspace", created);
    expect(existsSync(join(created, "initiatives", "new"))).toBe(true);
    const refused = await asNobody("serve", "--port", "0", "--workspace", dir);
    expect(refused.code).toBe(1);
    expect(refused.err).toContain("knows no home folder of your user");
  },
  60_000,
);
