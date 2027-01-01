/**
 * Everything that the repository reads and saves in the workspace goes through here, so that the
 * files of one change can be collected before any of them is replaced.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { dirname, join, sep } from "node:path";
import { DISK, type Disk } from "./disk.ts";

export interface FileChange {
  readonly path: string;
  /** Null means that the file is deleted. */
  readonly content: string | null;
}

export interface CollectedChange {
  readonly files: readonly FileChange[];
  /** Folders that are removed once the files are replaced, if nothing is left in them. */
  readonly folders: readonly string[];
}

/** Replaces and deletes the files of one change. */
export type CommitChange = (change: CollectedChange) => Promise<void>;

interface Change {
  /** By path. */
  readonly files: Map<string, string | null>;
  readonly folders: Set<string>;
  readonly after: (() => unknown)[];
  /** False once it is over, for work that outlives it but inherited its async context. */
  open: boolean;
}

/** Replaces a file in one step so readers never see it empty or half-written. */
async function writeFileAtomic(
  disk: Disk,
  path: string,
  content: string,
): Promise<void> {
  const tmp = `${path}.${crypto.randomUUID()}.tmp`;
  try {
    await disk.write(tmp, content);
    await disk.rename(tmp, path);
  } catch (err) {
    await disk.unlink(tmp).catch(() => {});
    throw err;
  }
}

const isInside = (path: string, folder: string): boolean =>
  path.startsWith(`${folder}${sep}`);

/** The files that the change writes in this folder or below it. */
const writtenIn = (change: Change, folder: string): readonly string[] =>
  [...change.files].flatMap(([path, content]) =>
    content !== null && isInside(path, folder) ? [path] : [],
  );

/** Whether the change removes this folder, so that only what it writes there is left. */
const isRemoved = (change: Change, folder: string): boolean =>
  writtenIn(change, folder).length === 0 &&
  [...change.folders].some((f) => folder === f || isInside(folder, f));

/**
 * Without `commit`, every write happens at once. With it, `collect` keeps the writes of a change in
 * memory. Only the code inside the change reads them, and all others read the files on disk.
 */
export class WorkspaceFiles {
  readonly #commit: CommitChange | undefined;
  readonly #isActive: () => Promise<boolean>;
  readonly #disk: Disk;
  readonly #change = new AsyncLocalStorage<Change>();

  constructor(
    commit?: CommitChange,
    /** Asked before each change. If it says no, the change is not collected. */
    isActive: () => Promise<boolean> = async () => true,
    disk: Disk = DISK,
  ) {
    this.#commit = commit;
    this.#isActive = isActive;
    this.#disk = disk;
  }

  #current(): Change | undefined {
    const change = this.#change.getStore();
    return change?.open ? change : undefined;
  }

  /**
   * Collects what `fn` writes and deletes, and commits all of it once `fn` returns. If `fn` throws,
   * nothing is committed. A nested call joins the outer one.
   */
  async collect<T>(fn: () => Promise<T>): Promise<T> {
    const commit = this.#commit;
    if (!commit || this.#current() || !(await this.#isActive())) return fn();
    const change: Change = {
      files: new Map(),
      folders: new Set(),
      after: [],
      open: true,
    };
    let result: T;
    try {
      result = await this.#change.run(change, fn);
    } finally {
      change.open = false;
    }
    const folders = [...change.folders];
    if (change.files.size > 0 || folders.length > 0) {
      await commit({
        files: Array.from(change.files, ([path, content]) => ({
          path,
          content,
        })),
        folders,
      });
    }
    // A folder that stays does no harm, and removing it again is safe.
    for (const folder of folders) {
      await this.#disk.removeFolder(folder).catch(() => {});
    }
    for (const after of change.after) await after();
    return result;
  }

  /**
   * Runs `fn` once the current change is committed, and never if it fails. Without one, it runs
   * now, and this returns what `fn` returns.
   */
  afterChange(fn: () => unknown): unknown {
    const change = this.#current();
    if (!change) return fn();
    change.after.push(fn);
    return undefined;
  }

  /** Fails with `ENOENT` if there is no such file. */
  async read(path: string): Promise<string> {
    const staged = this.#current()?.files.get(path);
    if (staged === null) {
      throw Object.assign(new Error(`ENOENT: no such file, open '${path}'`), {
        code: "ENOENT",
      });
    }
    return staged ?? this.#disk.read(path);
  }

  async exists(path: string): Promise<boolean> {
    const staged = this.#current()?.files.get(path);
    if (staged !== undefined) return staged !== null;
    return this.#disk.kind(path) !== null && !this.#disk.isFolder(path);
  }

  isFolder(path: string): boolean {
    const onDisk = this.#disk.isFolder(path);
    const change = this.#current();
    if (!change) return onDisk;
    return writtenIn(change, path).length > 0
      ? true
      : onDisk && !isRemoved(change, path);
  }

  /** The names of the files and folders in a folder. Empty if there is no such folder. */
  async list(folder: string): Promise<string[]> {
    const names = new Set(await this.#disk.list(folder).catch(() => []));
    const change = this.#current();
    if (change) {
      for (const name of names) {
        const path = join(folder, name);
        if (change.files.get(path) === null || isRemoved(change, path)) {
          names.delete(name);
        }
      }
      for (const path of writtenIn(change, folder)) {
        const [name] = path.slice(folder.length + 1).split(sep);
        if (name) names.add(name);
      }
    }
    return [...names].sort();
  }

  /** Whether this is a file, or a folder with a file somewhere in it. */
  async holdsFiles(path: string): Promise<boolean> {
    if (!this.isFolder(path)) return this.exists(path);
    for (const name of await this.list(path)) {
      if (await this.holdsFiles(join(path, name))) return true;
    }
    return false;
  }

  /** Replaces the content of a file, and creates its folders. */
  async write(path: string, content: string): Promise<void> {
    const change = this.#current();
    if (change) {
      change.files.set(path, content);
      return;
    }
    await this.#disk.makeFolder(dirname(path));
    await writeFileAtomic(this.#disk, path, content);
  }

  /** Deletes a file, if it is there. */
  async remove(path: string): Promise<void> {
    const change = this.#current();
    if (!change) await this.#disk.unlink(path).catch(() => {});
    else if (this.#disk.kind(path)) {
      change.files.set(path, null);
    } else change.files.delete(path);
  }

  /** Deletes a file, or a folder with everything in it. */
  async removeTree(path: string): Promise<void> {
    const change = this.#current();
    if (!change) return this.#disk.removeTree(path);
    // A link to a folder is removed as a file, so what it points to stays.
    const onDisk = this.#disk.kind(path);
    const isFolder = onDisk
      ? onDisk === "folder"
      : writtenIn(change, path).length > 0;
    if (!isFolder) return this.remove(path);
    for (const name of await this.list(path)) {
      await this.removeTree(join(path, name));
    }
    // This comes after the folders in it, so they are removed in this order.
    change.folders.add(path);
  }

  /** Renames at once. Only for what has to happen before anything of a change is collected. */
  async move(from: string, to: string): Promise<void> {
    await this.#disk.rename(from, to);
  }

  /** Creates a file at once, also during a change, if it is not there. */
  async createNow(path: string, content: string): Promise<void> {
    await this.#disk.makeFolder(dirname(path));
    if (!this.#disk.kind(path)) await this.#disk.write(path, content);
  }
}
