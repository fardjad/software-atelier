/**
 * Allows the extensions of temporary workspaces. What a test allows is saved in a folder of its
 * own, and never in the configuration folder of the account.
 */
import { rmSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { trialMachine } from "../../scripts/trial-machine.ts";
import { ensureWorkspaceKey } from "../../src/infrastructure/adapters/access/workspace-id.ts";
import { discoverWorkspaceExtensions } from "../../src/infrastructure/adapters/extensions/discover.ts";
import {
  type LoadedWorkspaceExtension,
  loadAllowedExtensions,
} from "../../src/infrastructure/adapters/extensions/workspace-extensions.ts";
import type { UseCases } from "../../src/infrastructure/shared/atelier.ts";
import {
  type ExtensionApprovals,
  extensionApprovals,
} from "../../src/infrastructure/shared/extension-approvals.ts";
import type { Machine } from "../../src/infrastructure/shared/machine.ts";
import { ExtensionHost } from "../../src/infrastructure/web-server/extension-host.ts";
import { testDisk } from "./memory-disk.ts";
import { canStartPrograms } from "./no-programs.ts";
import { playedBuild } from "./played-build.ts";

/** Where that machine keeps everything, in `testDisk`. */
export const machineFolder = canStartPrograms()
  ? await folderOnDisk()
  : resolve("/atelier-test-machine");
await testDisk.makeFolder(machineFolder);

async function folderOnDisk(): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "atelier-test-machine-"));
  process.on("exit", () => rmSync(folder, { recursive: true, force: true }));
  return folder;
}

/** The browser app as an installation has it, because building it takes a program. */
async function playedClient(): Promise<string> {
  const folder = join(machineFolder, "client");
  await testDisk.makeFolder(folder);
  for (const name of ["client.js", "client.js.map", "styles.css"]) {
    await testDisk.write(join(folder, name), `/* ${name} */`);
  }
  return folder;
}

/** What all tests of this process use in place of your account. */
export const MACHINE: Machine = {
  ...trialMachine(machineFolder, { disk: testDisk }),
  build: canStartPrograms() ? undefined : playedBuild,
  clientDir: canStartPrograms() ? undefined : await playedClient(),
};
export const testConfigFolder = MACHINE.configFolder;

export const testApprovals = (workspaceDir: string): ExtensionApprovals =>
  extensionApprovals(workspaceDir, MACHINE);

/** No key has this id, for what a test allows before anybody signed in. */
const NOBODY = "key-of-nobody";

/** Allows every extension of the workspace, with the code that it has now. */
export async function allowExtensions(
  workspaceDir: string,
): Promise<ExtensionApprovals> {
  await ensureWorkspaceKey(workspaceDir, testDisk);
  const approvals = testApprovals(workspaceDir);
  const { entries } = discoverWorkspaceExtensions(workspaceDir, testDisk);
  for (const entry of entries) {
    const found = await approvals.of(entry);
    if (found) await approvals.allow(NOBODY, entry.folder, found.code.digest);
  }
  return approvals;
}

/** Allows the extensions and imports their server modules, as the web app does. */
export const loadExtensions = async (
  workspaceDir: string,
): Promise<readonly LoadedWorkspaceExtension[]> =>
  loadAllowedExtensions(workspaceDir, await allowExtensions(workspaceDir));

/** For `startWebApp`, which would look in the account otherwise. */
export const testExtensionHost = (workspaceDir: string, useCases: UseCases) =>
  new ExtensionHost({
    workspaceDir,
    useCases,
    approvals: testApprovals(workspaceDir),
  });

/** The arguments that start `atelier` on that machine, where Sam is signed in. */
export const testProgram = (...args: readonly string[]): readonly string[] => [
  join(import.meta.dir, "test-program.ts"),
  machineFolder,
  ...args,
];
