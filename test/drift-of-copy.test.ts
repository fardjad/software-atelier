/** `atelier drift --without-web-app`, for the copy that somebody makes before an upgrade. */

import { expect, test } from "bun:test";
import { dirname, join } from "node:path";
import { trialMachine } from "../scripts/trial-machine.ts";
import { ensureWorkspaceKey } from "../src/infrastructure/adapters/access/workspace-id.ts";
import { InMemoryEventBus } from "../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { discoverWorkspaceExtensions } from "../src/infrastructure/adapters/extensions/discover.ts";
import { extensionApprovals } from "../src/infrastructure/shared/extension-approvals.ts";
import { createTestUseCases } from "./support/atelier.ts";
import { testDisk } from "./support/memory-disk.ts";
import { runHere } from "./support/program.ts";
import {
  keepInMemory,
  newWorkspace,
  repositoryOf,
  savedFile,
  savedFiles,
} from "./support/workspace.ts";

async function driftedWorkspace() {
  const dir = newWorkspace();
  const base = dirname(dir);
  const useCases = createTestUseCases(
    repositoryOf(dir),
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
  const copy = keepInMemory(join(base, "copy", ".atelier"));
  const makeCopy = async () => {
    for (const path of await savedFiles(dir)) {
      await savedFile(copy, path).write(await savedFile(dir, path).text());
    }
    // As for a commit, for which the user adds the data of this machine.
    await testDisk.removeTree(join(copy, ".local", "workspace-id"));
  };
  return { dir, copy, makeCopy, machine: join(base, "machine") };
}

const machineAt = (folder: string) =>
  trialMachine(folder, { passwordStore: false, disk: testDisk });

const listDrift = (machine: string, dir: string) =>
  runHere(
    [
      ...["drift", "--without-web-app", "--initiative", "shop"],
      ...["--workspace", dir],
    ],
    { machine: machineAt(machine) },
  );

test("lists the drift with no web app and no login", async () => {
  const { copy, makeCopy, machine } = await driftedWorkspace();
  await makeCopy();
  const { out, err, code } = await listDrift(machine, copy);
  expect([code, err]).toEqual([0, ""]);
  expect(out).toContain("page:design");
  expect(testDisk.kind(machine)).toBeNull();
});

test("runs an extension only if somebody allowed the same code on this machine", async () => {
  const { dir, copy, makeCopy, machine } = await driftedWorkspace();
  const ran = () => Reflect.get(globalThis, dir);
  await savedFile(dir, "extensions/notes/server.ts").write(
    `globalThis[${JSON.stringify(dir)}] = true;\nexport const operations = [];`,
  );
  await makeCopy();
  const before = await listDrift(machine, copy);
  expect(before.code).toBe(0);
  expect(before.err).toContain("notes");
  expect(ran()).toBeUndefined();

  await ensureWorkspaceKey(dir, testDisk);
  const approvals = extensionApprovals(dir, machineAt(machine));
  const [extension] = discoverWorkspaceExtensions(dir, testDisk).entries;
  const found = extension && (await approvals.of(extension));
  await approvals.allow("key-of-nobody", "notes", found?.code.digest ?? "");
  const after = await listDrift(machine, copy);
  expect([after.code, after.err]).toEqual([0, ""]);
  expect(after.out).toContain("page:design");
  expect(ran()).toBe(true);

  await savedFile(copy, "extensions/notes/server.ts").write(
    `globalThis[${JSON.stringify(dir)}] = "changed";`,
  );
  expect((await listDrift(machine, copy)).err).toContain("notes");
  expect(ran()).toBe(true);
});
