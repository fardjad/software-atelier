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
import { testDisk } from "./memory-disk.ts";
import { canStartPrograms } from "./no-programs.ts";
import { withSlashes } from "./paths.ts";

const inMemory = new Set<string>();

/**
 * The folder of a new workspace. In `test/real/`, where other programs read it, it is on the disk.
 */
export function newWorkspace(): string {
  return keepInMemory(
    join(machineFolder, `project-${inMemory.size + 1}`, ".atelier"),
  );
}

/** The same for a folder that the test names. */
export function keepInMemory(dir: string): string {
  if (canStartPrograms()) mkdirSync(dir, { recursive: true });
  else void testDisk.makeFolder(dir);
  inMemory.add(dir);
  return dir;
}

/** Where the files of this workspace are. */
export const diskOf = (dir: string): Disk =>
  inMemory.has(dir) ? testDisk : DISK;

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

/** The paths of all files of a workspace, with `/` on every system. */
export async function savedFiles(
  dir: string,
  folder = "",
): Promise<readonly string[]> {
  const names = await diskOf(dir).list(join(dir, folder));
  const found = names.map(async (name) => {
    const path = join(folder, name);
    return diskOf(dir).isFolder(join(dir, path))
      ? savedFiles(dir, path)
      : [withSlashes(path)];
  });
  return (await Promise.all(found)).flat();
}

export const isInMemory = (dir: string): boolean => inMemory.has(dir);

/** The text of every file of a workspace. */
export async function everyText(
  dir: string,
  folder?: string,
): Promise<readonly { readonly path: string; readonly text: string }[]> {
  return Promise.all(
    (await savedFiles(dir, folder)).map(async (path) => ({
      path,
      text: await savedFile(dir, path).text(),
    })),
  );
}

/** The same by path, to compare it with what is there later. */
export const contentOf = async (
  dir: string,
  folder?: string,
): Promise<Readonly<Record<string, string>>> =>
  Object.fromEntries(
    (await everyText(dir, folder)).map((f) => [f.path, f.text]),
  );
