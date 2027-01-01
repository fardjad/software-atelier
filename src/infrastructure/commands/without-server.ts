/**
 * What a command does if it finds no server. It only reads the versions of the workspace, to
 * say the same about them as the server would, and changes nothing.
 */
import { assertCurrentVersions } from "../../application/workspace/index.ts";
import type { PlaybookBundle } from "../../model/index.ts";
import type { Disk } from "../adapters/persistence/disk.ts";
import { FilesystemRepository } from "../adapters/persistence/filesystem-repository.ts";
import { serverHelp } from "../shared/server.ts";

/**
 * Throws the upgrade prompt or the read error. `isNew` if there is no workspace yet. It runs no
 * code of extensions, so of an initiative with the Playbook of one it compares only what
 * belongs to Core.
 */
export async function checkWithoutServer(
  workspaceDir: string,
  playbooks: readonly PlaybookBundle[],
  disk?: Disk,
): Promise<{ readonly isNew: boolean }> {
  const { stored, playbooks: declared } = await new FilesystemRepository(
    workspaceDir,
    playbooks,
    undefined,
    disk,
  ).readVersionState();
  assertCurrentVersions(stored, declared);
  return { isNew: stored.isNew && stored.local.isNew };
}

export function noServer(
  workspaceDir: string,
  help: readonly string[] = serverHelp(workspaceDir),
): Error {
  return new Error(
    [
      `Cannot connect to the Atelier server for ${workspaceDir}. Nothing was changed.`,
      ...help,
    ].join("\n"),
  );
}
