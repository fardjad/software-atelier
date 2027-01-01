/**
 * Files that are only in memory. `test/disk.test.ts` checks that they behave as those on a real
 * disk, so a test of a rule or a use case needs no real ones.
 */
import { dirname, sep } from "node:path";
import type { Disk } from "../../src/infrastructure/adapters/persistence/disk.ts";

const fail = (code: string, path: string): never => {
  throw Object.assign(new Error(`${code}: ${path}`), { code });
};

export function memoryDisk(): Disk {
  const files = new Map<string, string>();
  /** The names in each folder. */
  const folders = new Map<string, Set<string>>();
  const locked = new Set<string>();

  const add = (path: string) =>
    (folders.get(dirname(path)) ?? fail("ENOENT", path)).add(basename(path));
  const drop = (path: string) =>
    folders.get(dirname(path))?.delete(basename(path));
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
  const write = (path: string, content: string) => {
    if (folders.has(path)) fail("EISDIR", path);
    add(path);
    files.set(path, content);
  };
  const exists = (path: string) => files.has(path) || folders.has(path);
  const removeTree = (path: string) => {
    for (const all of [files, folders]) {
      for (const one of all.keys()) if (isInside(one, path)) all.delete(one);
    }
    drop(path);
  };

  return {
    read: async (path) => read(path),
    readBytes: async (path) => new TextEncoder().encode(read(path)),
    list: async (path) => [
      ...(folders.get(path) ??
        fail(files.has(path) ? "ENOTDIR" : "ENOENT", path)),
    ],
    kind: (path) =>
      files.has(path) ? "file" : folders.has(path) ? "folder" : null,
    isFolder: (path) => folders.has(path),
    write: async (path, content) => write(path, content),
    append: async (path, content) =>
      write(path, (files.get(path) ?? "") + content),
    makeFolder: async (path) => makeFolder(path),
    async rename(from, to) {
      if (!exists(from)) fail("ENOENT", from);
      if (files.has(from) && folders.has(to)) fail("EISDIR", to);
      if (folders.get(to)?.size) fail("ENOTEMPTY", to);
      add(to);
      const content = files.get(from);
      if (content !== undefined) {
        files.delete(from);
        files.set(to, content);
        drop(from);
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
    },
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
    tryLock(path) {
      if (locked.has(path)) return null;
      locked.add(path);
      return () => void locked.delete(path);
    },
  };
}
