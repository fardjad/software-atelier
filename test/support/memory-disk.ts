/**
 * Files that are only in memory. `test/real/disk.real.ts` checks that they behave as those on a real
 * disk, so a test of a rule or a use case needs no real ones.
 */
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import {
  DISK,
  type Disk,
} from "../../src/infrastructure/adapters/persistence/disk.ts";
import { findInMemory } from "./memory-modules.ts";
import { canStartPrograms } from "./no-programs.ts";

const fail = (code: string, path: string): never => {
  throw Object.assign(new Error(`${code}: ${path}`), { code });
};

/** As on a real disk, a relative path starts in the folder that the program runs in. */
const fromHere = (disk: Disk): Disk => ({
  ...(Object.fromEntries(
    Object.entries(disk).map(([name, call]) => [
      name,
      (path: string, ...rest: unknown[]) => call(resolve(path), ...rest),
    ]),
  ) as unknown as Disk),
  rename: (from, to) => disk.rename(resolve(from), resolve(to)),
  moveFile: (from, to) => disk.moveFile(resolve(from), resolve(to)),
});

export function memoryDisk(): Disk {
  const files = new Map<string, string>();
  /** The names in each folder. */
  const folders = new Map<string, Set<string>>();
  const locked = new Set<string>();
  const versions = new Map<string, number>();
  const times = new Map<string, number>();
  let writes = 0;
  const watchers = new Set<(path: string) => void>();
  const tellWatchers = (path: string) => {
    for (const tell of [...watchers]) queueMicrotask(() => tell(path));
  };
  const changed = (path: string) => {
    versions.set(path, ++writes);
    times.set(path, Date.now());
    tellWatchers(path);
  };

  const add = (path: string) =>
    (folders.get(dirname(path)) ?? fail("ENOENT", path)).add(basename(path));
  const drop = (path: string) => {
    if (folders.get(dirname(path))?.delete(basename(path))) tellWatchers(path);
  };
  const basename = (path: string) => path.slice(path.lastIndexOf(sep) + 1);
  const isInside = (path: string, folder: string) =>
    path.startsWith(folder) &&
    (path.length === folder.length || path[folder.length] === sep);

  const makeFolder = (path: string): void => {
    if (folders.has(path)) return;
    if (files.has(path)) fail("EEXIST", path);
    const parent = dirname(path);
    if (parent !== path) {
      makeFolder(parent);
      add(path);
    }
    folders.set(path, new Set());
  };
  const read = (path: string): string =>
    files.get(path) ?? fail(folders.has(path) ? "EISDIR" : "ENOENT", path);
  const list = (path: string): string[] => [
    ...(folders.get(path) ??
      fail(files.has(path) ? "ENOTDIR" : "ENOENT", path)),
  ];
  const write = (path: string, content: string) => {
    if (folders.has(path)) fail("EISDIR", path);
    add(path);
    files.set(path, content);
    changed(path);
  };
  const exists = (path: string) => files.has(path) || folders.has(path);
  const removeTree = (path: string) => {
    for (const all of [files, folders]) {
      for (const one of all.keys()) if (isInside(one, path)) all.delete(one);
    }
    drop(path);
  };

  const rename = async (from: string, to: string): Promise<void> => {
    if (!exists(from)) fail("ENOENT", from);
    if (files.has(from) && folders.has(to)) fail("EISDIR", to);
    if (folders.get(to)?.size) fail("ENOTEMPTY", to);
    add(to);
    const content = files.get(from);
    if (content !== undefined) {
      files.delete(from);
      files.set(to, content);
      drop(from);
      changed(to);
      return;
    }
    const moved = (path: string) => to + path.slice(from.length);
    for (const [path, content] of [...files]) {
      if (!isInside(path, from)) continue;
      files.delete(path);
      files.set(moved(path), content);
    }
    for (const [path, names] of [...folders]) {
      if (!isInside(path, from)) continue;
      folders.delete(path);
      folders.set(moved(path), names);
    }
    drop(from);
  };

  const realPath = (path: string) =>
    exists(path) ? path : fail("ENOENT", path);
  const readBytes = (path: string) => new TextEncoder().encode(read(path));
  const version = (path: string) =>
    files.has(path) ? String(versions.get(path)) : null;
  const isFile = (path: string) => files.has(path);
  const isFolder = (path: string) => folders.has(path);

  return fromHere({
    realPath: async (path) => realPath(path),
    realPathNow: realPath,
    read: async (path) => read(path),
    readBytes: async (path) => readBytes(path),
    readBytesNow: readBytes,
    async *readInParts(path) {
      yield read(path);
    },
    list: async (path) => list(path),
    readNow: read,
    listNow: list,
    kind: (path) =>
      files.has(path) ? "file" : folders.has(path) ? "folder" : null,
    isFolder,
    isFile,
    findModule: (folder, ...rest) =>
      findInMemory({ isFile, isFolder, readNow: read }, folder, ...rest),
    write: async (path, content) => write(path, content),
    async writeNew(path, content) {
      if (exists(path)) return false;
      write(path, content);
      return true;
    },
    append: async (path, content) =>
      write(path, (files.get(path) ?? "") + content),
    makeFolder: async (path) => makeFolder(path),
    rename,
    moveFile: rename,
    async unlink(path) {
      if (folders.has(path)) fail("EISDIR", path);
      if (!files.delete(path)) fail("ENOENT", path);
      drop(path);
    },
    async removeFolder(path) {
      const names = folders.get(path) ?? fail("ENOENT", path);
      if (names.size > 0) fail("ENOTEMPTY", path);
      folders.delete(path);
      drop(path);
    },
    removeTree: async (path) => removeTree(path),
    async fsync(path) {
      if (!exists(path)) fail("ENOENT", path);
    },
    version: async (path) => version(path),
    versionNow: version,
    changedAt: async (path) =>
      files.has(path) ? (times.get(path) ?? null) : null,
    watch(folder, onChange, { deep = false } = {}) {
      makeFolder(folder);
      const tell = (path: string) => {
        if (!watchers.has(tell) || !isInside(path, folder)) return;
        if (deep || dirname(path) === folder) onChange(relative(folder, path));
      };
      watchers.add(tell);
      return () => void watchers.delete(tell);
    },
    tryLock(path) {
      if (locked.has(path)) return null;
      locked.add(path);
      return () => void locked.delete(path);
    },
  });
}

/**
 * The disk of the machine that the tests play. All of them share one, as all programs on a machine
 * do. In `test/real/`, other programs read it, so it is the real one there.
 */
export const testDisk: Disk = canStartPrograms() ? DISK : memoryDisk();

/** A folder on it that nobody else uses. */
export async function temporaryFolder(): Promise<string> {
  const folder = join(tmpdir(), `atelier-${crypto.randomUUID()}`);
  await testDisk.makeFolder(folder, 0o700);
  return folder;
}
