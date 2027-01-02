/** What the storage of a workspace needs from a file system. Everything else builds on this. */
import {
  constants,
  createReadStream,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  watch,
} from "node:fs";
import {
  appendFile,
  chmod,
  copyFile,
  link,
  mkdir,
  open,
  readdir,
  readFile,
  realpath,
  rm,
  rmdir,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
import { onceFree, replaceOpen } from "./open-files.ts";
import { tryFileLock } from "./workspace-lock.ts";

/** Like Node.js, each call fails with an error whose `code` says why, such as `ENOENT`. */
export interface Disk {
  read(path: string): Promise<string>;
  readBytes(path: string): Promise<Uint8Array>;
  /** For a file that can be too long to have in memory. */
  readInParts(path: string): AsyncIterable<string>;
  /** The names in a folder, in any order. */
  list(folder: string): Promise<string[]>;
  /** For a caller that cannot wait. */
  readNow(path: string): string;
  readBytesNow(path: string): Uint8Array;
  listNow(folder: string): string[];
  realPathNow(path: string): string;
  /**
   * Another text after each change of a file. It can also be another one without a change, because
   * two changes at almost the same moment look the same. Null if the file is not there.
   */
  versionNow(path: string): string | null;
  /** The file that code in this folder gets for an import, as Bun finds it. Fails without one. */
  findModule(
    folder: string,
    specifier: string,
    how?: "import" | "require",
  ): string;
  /** The path without links. Fails if nothing is there. */
  realPath(path: string): Promise<string>;
  /** What is there. It does not follow a link. */
  kind(path: string): "file" | "folder" | "link" | null;
  /** Also true for a link to a folder. */
  isFolder(path: string): boolean;
  /** Also true for a link to a file. */
  isFile(path: string): boolean;
  /** With a mode, for a file that only the user can read. It counts only for a new file. */
  write(path: string, content: string, mode?: number): Promise<void>;
  /** Writes a whole file, and returns false if one is there, also if two programs do it at once. */
  writeNew(path: string, content: string): Promise<boolean>;
  /** Creates the file if it is not there. Nobody else can read it. */
  append(path: string, content: string): Promise<void>;
  /** Creates the folder and those above it. */
  makeFolder(path: string, mode?: number): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  /** Also to another file system. After that, only the user can read it. */
  moveFile(from: string, to: string): Promise<void>;
  unlink(path: string): Promise<void>;
  /** Only an empty one. */
  removeFolder(path: string): Promise<void>;
  /** Also if it is not there. */
  removeTree(path: string): Promise<void>;
  /** What the system still has in memory about a file or a folder goes to the disk. */
  fsync(path: string): Promise<void>;
  /** Another text for each time that a file was replaced. Null if it is not there. */
  version(path: string): Promise<string | null>;
  /** When a file was written last, like `Date.now()`. Null if it is not there. */
  changedAt(path: string): Promise<number | null>;
  /**
   * Calls back with the name of what changed in a folder, or with null if the system does not say.
   * Makes the folder if it is not there. With `deep`, also for the folders in it, by their path from
   * there. What goes wrong later ends it, and is said to `onError`.
   */
  watch(
    folder: string,
    onChange: (name: string | null) => void,
    options?: {
      readonly deep?: boolean;
      readonly onError?: (error: Error) => void;
    },
  ): () => void;
  /** Takes a lock that no other process can have. Null if somebody has it. */
  tryLock(path: string): (() => void) | null;
}

/** After a change, a file can change again for this long without getting another time. */
const SETTLED_MS = 2000;

export const DISK: Disk = {
  read: (path) => onceFree(path, () => readFile(path, "utf8")),
  readBytes: (path) => onceFree(path, () => readFile(path)),
  readInParts: (path) => createReadStream(path, { encoding: "utf8" }),
  list: (folder) => readdir(folder),
  readNow: (path) => readFileSync(path, "utf8"),
  readBytesNow: (path) => readFileSync(path),
  listNow: (folder) => readdirSync(folder),
  realPathNow: (path) => realpathSync(path),
  versionNow(path) {
    const found = statSync(path, { bigint: true, throwIfNoEntry: false });
    if (!found) return null;
    const { ino, size, mtimeNs, ctimeNs, mtimeMs, ctimeMs } = found;
    const changedAt = Math.max(Number(mtimeMs), Number(ctimeMs));
    const isSettled = Date.now() - changedAt > SETTLED_MS;
    // A program can set `mtime` back, but not `ctime`.
    return [
      ...[ino, size, mtimeNs, ctimeNs],
      ...(isSettled ? [] : [crypto.randomUUID()]),
    ].join(":");
  },
  findModule: (folder, specifier, how = "import") =>
    how === "require"
      ? createRequire(join(folder, "index.js")).resolve(specifier)
      : Bun.resolveSync(specifier, folder),
  kind(path) {
    const found = lstatSync(path, { throwIfNoEntry: false });
    if (!found) return null;
    if (found.isSymbolicLink()) return "link";
    return found.isDirectory() ? "folder" : "file";
  },
  realPath: (path) => realpath(path),
  isFolder: (path) =>
    statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false,
  isFile: (path) =>
    statSync(path, { throwIfNoEntry: false })?.isFile() ?? false,
  write: (path, content, mode) =>
    writeFile(path, content, mode ? { mode } : {}),
  async writeNew(path, content) {
    const temporary = `${path}.${crypto.randomUUID()}.tmp`;
    try {
      await writeFile(temporary, content);
      // Unlike a rename, it does not replace what another program wrote.
      await link(temporary, path);
      return true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "EEXIST") return false;
      throw err;
    } finally {
      await rm(temporary, { force: true });
    }
  },
  append: (path, content) =>
    onceFree(path, () => appendFile(path, content, { mode: 0o600 })),
  async makeFolder(path, mode) {
    await mkdir(path, { recursive: true, ...(mode ? { mode } : {}) });
  },
  rename: replaceOpen,
  async moveFile(from, to) {
    try {
      await replaceOpen(from, to);
    } catch {
      await copyFile(from, to, constants.COPYFILE_EXCL);
      await unlink(from).catch(() => {});
    }
    await chmod(to, 0o600);
  },
  unlink: (path) => onceFree(path, () => unlink(path)),
  removeFolder: (path) => onceFree(path, () => rmdir(path)),
  removeTree: (path) =>
    onceFree(path, () => rm(path, { recursive: true, force: true })),
  async fsync(path) {
    const isFolder = (await stat(path)).isDirectory();
    // Windows does not let a program open a folder for this. So on Windows, a power cut can still
    // undo a rename, which is an entry in a folder.
    if (isFolder && process.platform === "win32") return;
    // Windows only does this for a file that is open for writing.
    const handle = await onceFree(path, () =>
      open(path, isFolder ? "r" : "r+"),
    );
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
  },
  async version(path) {
    try {
      const { ino, size, mtimeNs } = await stat(path, { bigint: true });
      return `${ino}:${size}:${mtimeNs}`;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw err;
    }
  },
  changedAt: async (path) =>
    statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? null,
  watch(folder, onChange, { deep = false, onError } = {}) {
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    const watcher = watch(folder, { recursive: deep }, (_event, name) =>
      onChange(name),
    );
    if (onError) watcher.on("error", onError);
    return () => watcher.close();
  },
  tryLock: tryFileLock,
};

/** Nobody sees half of the new content, and only the user can read it. */
export async function replaceFile(
  disk: Disk,
  path: string,
  content: string,
): Promise<void> {
  const temporary = `${path}.${crypto.randomUUID()}.tmp`;
  try {
    await disk.write(temporary, content, 0o600);
    await disk.fsync(temporary);
    await disk.rename(temporary, path);
  } finally {
    await disk.removeTree(temporary);
  }
}
