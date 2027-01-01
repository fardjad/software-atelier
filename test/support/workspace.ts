/**
 * Workspaces for tests. Their content is in memory, so nothing waits for a disk and nothing is
 * left behind. Only what is about real files, processes, or crashes needs `mkdtemp`.
 */
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  DISK,
  type Disk,
} from "../../src/infrastructure/adapters/persistence/disk.ts";
import { FilesystemRepository } from "../../src/infrastructure/adapters/persistence/filesystem-repository.ts";
import type { PlaybookBundle } from "../../src/model/index.ts";
import { EMBEDDED_PLAYBOOK_BUNDLES } from "../../src/playbooks/index.ts";
import { machineFolder } from "./allowed-extensions.ts";
import { memoryDisk } from "./memory-disk.ts";

/** All of them share one, as all programs on a machine do. */
const memory = memoryDisk();
const inMemory = new Set<string>();

/**
 * The folder of a new workspace. The folder itself is there, for extensions and for the id of the
 * workspace, but what `repositoryOf` saves is only in memory.
 */
export function newWorkspace(): string {
  return keepInMemory(
    join(machineFolder, `project-${inMemory.size + 1}`, ".atelier"),
  );
}

/** The same for a folder that the test names. */
export function keepInMemory(dir: string): string {
  mkdirSync(dir, { recursive: true });
  inMemory.add(dir);
  return dir;
}

/** Where the files of this workspace are. */
export const diskOf = (dir: string): Disk =>
  inMemory.has(dir) ? memory : DISK;

/** What another program of this machine reads and saves there too. */
export const repositoryOf = (
  dir: string,
  bundles: readonly PlaybookBundle[] = EMBEDDED_PLAYBOOK_BUNDLES,
  disk = diskOf(dir),
): FilesystemRepository =>
  new FilesystemRepository(dir, bundles, undefined, disk);

/** A file in a workspace, as the storage saved it, or as an older version left it. */
export function savedFile(dir: string, ...path: readonly string[]) {
  const file = join(dir, ...path);
  const text = () => diskOf(dir).read(file);
  return {
    text,
    json: async () => JSON.parse(await text()),
    write: async (content: string) => {
      await diskOf(dir).makeFolder(dirname(file));
      await diskOf(dir).write(file, content);
    },
  };
}

/** The paths of all files of a workspace. */
export async function savedFiles(
  dir: string,
  folder = "",
): Promise<readonly string[]> {
  const names = await diskOf(dir).list(join(dir, folder));
  const found = names.map(async (name) => {
    const path = join(folder, name);
    return diskOf(dir).isFolder(join(dir, path))
      ? savedFiles(dir, path)
      : [path];
  });
  return (await Promise.all(found)).flat();
}

export const isInMemory = (dir: string): boolean => inMemory.has(dir);
