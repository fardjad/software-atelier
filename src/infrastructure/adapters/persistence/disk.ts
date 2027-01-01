/** What the storage of a workspace needs from a file system. Everything else builds on this. */
import { lstatSync, statSync } from "node:fs";
import {
  appendFile,
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rm,
  rmdir,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import { tryFileLock } from "./workspace-lock.ts";

/** Like Node.js, each call fails with an error whose `code` says why, such as `ENOENT`. */
export interface Disk {
  read(path: string): Promise<string>;
  readBytes(path: string): Promise<Uint8Array>;
  /** The names in a folder, in any order. */
  list(folder: string): Promise<string[]>;
  /** What is there. It does not follow a link. */
  kind(path: string): "file" | "folder" | "link" | null;
  /** Also true for a link to a folder. */
  isFolder(path: string): boolean;
  write(path: string, content: string): Promise<void>;
  /** Creates the file if it is not there. Nobody else can read it. */
  append(path: string, content: string): Promise<void>;
  /** Creates the folder and those above it. */
  makeFolder(path: string, mode?: number): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  unlink(path: string): Promise<void>;
  /** Only an empty one. */
  removeFolder(path: string): Promise<void>;
  /** Also if it is not there. */
  removeTree(path: string): Promise<void>;
  /** What the system still has in memory about a file or a folder goes to the disk. */
  fsync(path: string): Promise<void>;
  /** Takes a lock that no other process can have. Null if somebody has it. */
  tryLock(path: string): (() => void) | null;
}

export const DISK: Disk = {
  read: (path) => readFile(path, "utf8"),
  readBytes: (path) => readFile(path),
  list: (folder) => readdir(folder),
  kind(path) {
    const found = lstatSync(path, { throwIfNoEntry: false });
    if (!found) return null;
    if (found.isSymbolicLink()) return "link";
    return found.isDirectory() ? "folder" : "file";
  },
  isFolder: (path) =>
    statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false,
  write: (path, content) => writeFile(path, content),
  append: (path, content) => appendFile(path, content, { mode: 0o600 }),
  async makeFolder(path, mode) {
    await mkdir(path, { recursive: true, ...(mode ? { mode } : {}) });
  },
  rename,
  unlink,
  removeFolder: (path) => rmdir(path),
  removeTree: (path) => rm(path, { recursive: true, force: true }),
  async fsync(path) {
    const isFolder = (await stat(path)).isDirectory();
    // Windows does not let a program open a folder for this. So on Windows, a power cut can still
    // undo a rename, which is an entry in a folder.
    if (isFolder && process.platform === "win32") return;
    // Windows only does this for a file that is open for writing.
    const handle = await open(path, isFolder ? "r" : "r+");
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
  },
  tryLock: tryFileLock,
};
