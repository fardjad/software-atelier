/**
 * Allows the extensions of temporary workspaces. What a test allows is saved in a folder of its
 * own, and never in the configuration folder of the account.
 */
import { rmSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
import { ExtensionHost } from "../../src/infrastructure/web-server/extension-host.ts";

/** Where that machine keeps everything. */
export const machineFolder = await mkdtemp(
  join(tmpdir(), "atelier-test-machine-"),
);
process.on("exit", () =>
  rmSync(machineFolder, { recursive: true, force: true }),
);

/** What all tests of this process use in place of your account. */
export const MACHINE = trialMachine(machineFolder);
export const testConfigFolder = MACHINE.configFolder;

export const testApprovals = (workspaceDir: string): ExtensionApprovals =>
  extensionApprovals(workspaceDir, testConfigFolder);

/** No key has this id, for what a test allows before anybody signed in. */
const NOBODY = "key-of-nobody";

/** Allows every extension of the workspace, with the code that it has now. */
export async function allowExtensions(
  workspaceDir: string,
): Promise<ExtensionApprovals> {
  await ensureWorkspaceKey(workspaceDir);
  const approvals = testApprovals(workspaceDir);
  for (const entry of discoverWorkspaceExtensions(workspaceDir).entries) {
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
