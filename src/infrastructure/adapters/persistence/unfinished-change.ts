/**
 * Saves a change of several files so that a crash or a power cut cannot leave only a part of it.
 * The whole change is first written into one file, and only then are the files replaced. Whoever
 * gets the write lock and finds that file finishes the change.
 */
import {
  mkdir,
  open,
  readdir,
  readFile,
  rename,
  rmdir,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { z } from "zod";
import type { ValidationIssue } from "../../../model/workspace/index.ts";
import type { CollectedChange } from "./workspace-files.ts";

/** The file system calls that make a change durable. Tests replace them to fail or to stop. */
export interface Disk {
  rename(from: string, to: string): Promise<void>;
  unlink(path: string): Promise<void>;
  /** What the system still has in memory about a file or a folder goes to the disk. */
  fsync(path: string): Promise<void>;
}

export const DISK: Disk = {
  rename,
  unlink,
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
};

const FORMAT_VERSION = 1;

interface PreparedFile {
  /** Relative to the workspace, with `/` between its parts. */
  readonly path: string;
  /** Null means that the file is deleted. */
  readonly content: string | null;
  /** A hash of the content before the change, or null if there was no file. */
  readonly before: string | null;
}

interface PreparedChange {
  readonly formatVersion: number;
  readonly at: string;
  readonly files: readonly PreparedFile[];
  /** Folders that are removed once the files are replaced, if nothing is left in them. */
  readonly folders: readonly string[];
}

const localPath = (workspaceDir: string, name: string): string =>
  join(workspaceDir, ".local", name);

const JOURNAL = "unfinished-change.json";
const SAVED_CHANGES = "unfinished";

const preparedSchema = z.object({
  formatVersion: z.number(),
  at: z.iso.datetime(),
  files: z.array(
    z.object({
      path: z.string().min(1),
      content: z.string().nullable(),
      before: z.string().nullable(),
    }),
  ),
  folders: z.array(z.string().min(1)),
});

function readPrepared(text: string): PreparedChange | null {
  try {
    const change = preparedSchema.safeParse(JSON.parse(text));
    return change.success && change.data.formatVersion === FORMAT_VERSION
      ? change.data
      : null;
  } catch {
    return null;
  }
}

export const journalPath = (workspaceDir: string): string =>
  localPath(workspaceDir, JOURNAL);

/** Changes with each finished change of several files, so that a reader notices it. */
const generationPath = (workspaceDir: string): string =>
  localPath(workspaceDir, "generation");

/** Its presence says that changes of this workspace are saved in this way. */
const activationPath = (workspaceDir: string): string =>
  localPath(workspaceDir, "recovery.json");

/** The change was prepared, so it is not lost, but its files could not all be replaced. */
export class UnfinishedChangeError extends Error {
  constructor(workspaceDir: string, cause: unknown) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    super(
      `A change is saved only in part and needs recovery: ${reason} The whole change is in ${journalPath(workspaceDir)}. Do not delete this file. Fix the cause, for example free disk space or permissions, and then run any atelier command while the web app runs, or restart the web app. Either finishes the change.`,
      { cause },
    );
    this.name = "UnfinishedChangeError";
  }
}

async function textOrNull(path: string): Promise<string | null> {
  return readFile(path, "utf8").catch((err: NodeJS.ErrnoException) => {
    if (err.code === "ENOENT") return null;
    throw err;
  });
}

const exists = (path: string): Promise<boolean> =>
  stat(path).then(
    () => true,
    (err: NodeJS.ErrnoException) => {
      if (err.code === "ENOENT") return false;
      throw err;
    },
  );

const hashOf = (content: string | Uint8Array): string =>
  new Bun.CryptoHasher("sha256").update(content).digest("hex");

async function hashOfFile(path: string): Promise<string | null> {
  return readFile(path).then(hashOf, (err: NodeJS.ErrnoException) => {
    if (err.code === "ENOENT") return null;
    throw err;
  });
}

/** The full path of a file of the change. Fails if it leads out of the workspace. */
function inWorkspace(workspaceDir: string, path: string): string {
  const root = resolve(workspaceDir);
  const full = resolve(root, path);
  const inner = relative(root, full);
  if (
    isAbsolute(path) ||
    inner === "" ||
    inner === ".." ||
    inner.startsWith(`..${sep}`) ||
    isAbsolute(inner)
  ) {
    throw new Error(`"${path}" leads out of the workspace ${root}.`);
  }
  return full;
}

class ChangedSincePreparation extends Error {}

async function stateOfFile(path: string, file: PreparedFile) {
  const now = await hashOfFile(path).catch((err: NodeJS.ErrnoException) => {
    if (err.code === "EISDIR" || err.code === "ENOTDIR") return undefined;
    throw err;
  });
  const wanted = file.content === null ? null : hashOf(file.content);
  return now === wanted ? "saved" : now === file.before ? "pending" : "changed";
}

/** The folders from that of this file up to the workspace. */
function foldersOf(workspaceDir: string, path: string): readonly string[] {
  const root = resolve(workspaceDir);
  const folders: string[] = [];
  for (let dir = dirname(resolve(path)); dir.startsWith(root); ) {
    folders.push(dir);
    if (dir === root) break;
    dir = dirname(dir);
  }
  return folders;
}

async function fsyncFolders(
  disk: Disk,
  folders: Iterable<string>,
): Promise<void> {
  // At once, because a disk can do this for several of them in the time of one.
  await Promise.all(
    [...new Set(folders)].map((folder) =>
      disk.fsync(folder).catch((err: NodeJS.ErrnoException) => {
        // The change removed it.
        if (err.code !== "ENOENT") throw err;
      }),
    ),
  );
}

/** Writes a file next to the one that it will replace, and puts its content on the disk. */
async function writeBeside(
  disk: Disk,
  tmp: string,
  content: string,
): Promise<void> {
  await mkdir(dirname(tmp), { recursive: true });
  await writeFile(tmp, content);
  await disk.fsync(tmp);
}

/** Replaces a file in one step, with its content on the disk before it gets its name. */
async function replace(
  disk: Disk,
  path: string,
  content: string,
  tmp: string,
): Promise<void> {
  try {
    await writeBeside(disk, tmp, content);
    await disk.rename(tmp, path);
  } catch (err) {
    await unlink(tmp).catch(() => {});
    throw err;
  }
}

async function remove(disk: Disk, path: string): Promise<void> {
  await disk.unlink(path).catch((err: NodeJS.ErrnoException) => {
    if (err.code !== "ENOENT") throw err;
  });
}

/** Like `replace`, and also on the disk is the new name when this returns. */
async function replaceDurably(
  disk: Disk,
  workspaceDir: string,
  path: string,
  content: string,
): Promise<void> {
  await replace(disk, path, content, `${path}.${crypto.randomUUID()}.tmp`);
  await fsyncFolders(disk, foldersOf(workspaceDir, path));
}

/**
 * Replaces the files that do not have their new content yet, and then deletes the file with the
 * change. Doing this again gives the same result.
 */
async function finish(
  disk: Disk,
  workspaceDir: string,
  { at, files, folders }: PreparedChange,
): Promise<void> {
  const todo: PreparedFile[] = [];
  const kept: string[] = [];
  const paths = files.map((file) => ({
    file,
    path: inWorkspace(workspaceDir, file.path),
  }));
  // Look at all of them first, so that nothing is replaced if one was changed by somebody else.
  for (const { file, path } of paths) {
    const state = await stateOfFile(path, file);
    if (state === "saved") {
      if (file.content !== null) kept.push(path);
    } else if (state === "pending") {
      todo.push(file);
    } else {
      throw new ChangedSincePreparation(
        `${file.path} was changed after the change from ${at} was prepared, so nothing else of that change was replaced. Put the file back as it was.`,
      );
    }
  }
  // Always the same name, so that a repair uses up what a crash left.
  const beside = (path: string) => `${path}.unfinished.tmp`;
  const staged = await Promise.allSettled([
    ...todo.flatMap(({ path, content }) =>
      content === null
        ? []
        : [writeBeside(disk, beside(inWorkspace(workspaceDir, path)), content)],
    ),
    // These had their new content already, for example from before a crash.
    ...kept.map((path) => disk.fsync(path)),
  ]);
  const failed = staged.find((r) => r.status === "rejected");
  if (failed?.status === "rejected") throw failed.reason;
  for (const file of todo) {
    const path = inWorkspace(workspaceDir, file.path);
    if (file.content === null) await remove(disk, path);
    else await disk.rename(beside(path), path);
  }
  const removed = folders.map((f) => inWorkspace(workspaceDir, f));
  for (const folder of removed) await rmdir(folder).catch(() => {});
  await fsyncFolders(disk, [
    ...paths.flatMap(({ path }) => foldersOf(workspaceDir, path)),
    ...removed.flatMap((f) => foldersOf(workspaceDir, f)),
  ]);
  await replaceDurably(
    disk,
    workspaceDir,
    generationPath(workspaceDir),
    crypto.randomUUID(),
  );
  const journal = journalPath(workspaceDir);
  await remove(disk, journal);
  await fsyncFolders(disk, [dirname(journal)]);
}

/** Leave the original journal intact and make it safe for readers to proceed. */
async function setAside(disk: Disk, workspaceDir: string): Promise<void> {
  const archive = localPath(workspaceDir, SAVED_CHANGES);
  const journal = journalPath(workspaceDir);
  await mkdir(archive, { recursive: true });
  const stamp = new Date().toISOString().replaceAll(":", "-");
  await replaceDurably(
    disk,
    workspaceDir,
    generationPath(workspaceDir),
    crypto.randomUUID(),
  );
  await disk.rename(
    journal,
    join(archive, `${stamp}-${crypto.randomUUID()}.json`),
  );
  await fsyncFolders(disk, [archive, dirname(journal)]);
}

export async function savedChangeWarnings(
  workspaceDir: string,
): Promise<ValidationIssue[]> {
  const archive = localPath(workspaceDir, SAVED_CHANGES);
  const entries = await readdir(archive, { withFileTypes: true }).catch(
    (err: NodeJS.ErrnoException) => {
      if (err.code === "ENOENT") return [];
      throw err;
    },
  );
  const warnings = await Promise.all(
    entries
      .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
      .map(async ({ name }): Promise<ValidationIssue | null> => {
        const text = await textOrNull(join(archive, name));
        if (text === null) return null;
        const location = resolve(archive, name);
        const change = readPrepared(text);
        let message =
          "Atelier kept an unfinished change in a format it cannot read.";
        if (change) {
          const files = await Promise.all(
            change.files.map(async (file) => ({
              path: file.path,
              state: await Promise.resolve()
                .then(() =>
                  stateOfFile(inWorkspace(workspaceDir, file.path), file),
                )
                .catch(() => "unreadable"),
            })),
          );
          const list = (state: string) =>
            files
              .filter((file) => file.state === state)
              .map((file) => file.path)
              .join(", ");
          message = [
            `Atelier set aside an unfinished change from ${change.at}.`,
            list("saved") && `Already saved: ${list("saved")}.`,
            list("pending") && `Still pending: ${list("pending")}.`,
            list("changed") && `Changed since preparation: ${list("changed")}.`,
            list("unreadable") && `Could not check: ${list("unreadable")}.`,
          ]
            .filter(Boolean)
            .join(" ");
        }
        return {
          severity: "warning",
          category: "workspace",
          code: "unfinished-change",
          artifactId: "workspace",
          location,
          message,
          suggestion: `Compare the current files with the saved contents in ${location}, with an agent if you want. Delete the saved change file after you resolve it.`,
        };
      }),
  );
  return warnings.filter((warning) => warning !== null);
}

/** Writes the whole change into one file. If this fails, nothing of the change is saved. */
async function prepare(
  disk: Disk,
  workspaceDir: string,
  { files, folders }: CollectedChange,
): Promise<PreparedChange> {
  const inside = (path: string): string => {
    const inner = relative(resolve(workspaceDir), resolve(path));
    inWorkspace(workspaceDir, inner);
    return inner.split(sep).join("/");
  };
  const change: PreparedChange = {
    formatVersion: FORMAT_VERSION,
    at: new Date().toISOString(),
    files: await Promise.all(
      files.map(async ({ path, content }) => ({
        path: inside(path),
        content,
        before: await hashOfFile(path),
      })),
    ),
    folders: folders.map(inside),
  };
  const journal = resolve(journalPath(workspaceDir));
  await replace(
    disk,
    journal,
    JSON.stringify(change),
    `${journal}.${crypto.randomUUID()}.tmp`,
  );
  try {
    await fsyncFolders(disk, foldersOf(workspaceDir, journal));
  } catch (err) {
    // Nothing is replaced yet, so the change can still be given up.
    await unlink(journal).catch(() => {});
    throw err;
  }
  return change;
}

/**
 * Saves the files of a change. Call it while holding the write lock. A change of one file is
 * replaced in one step, so it needs no file with the change.
 */
export async function commitChange(
  workspaceDir: string,
  change: CollectedChange,
  disk: Disk = DISK,
): Promise<void> {
  const [only, ...more] = change.files;
  if (more.length === 0) {
    if (!only) return;
    const path = resolve(only.path);
    inWorkspace(workspaceDir, relative(resolve(workspaceDir), path));
    if (only.content !== null) {
      return replaceDurably(disk, workspaceDir, path, only.content);
    }
    await remove(disk, path);
    return fsyncFolders(disk, foldersOf(workspaceDir, path));
  }
  const prepared = await prepare(disk, workspaceDir, change);
  try {
    await finish(disk, workspaceDir, prepared);
  } catch (err) {
    throw new UnfinishedChangeError(workspaceDir, err);
  }
}

/** Whether a change was prepared and is not finished. */
export const hasUnfinishedChange = (workspaceDir: string): Promise<boolean> =>
  exists(journalPath(workspaceDir));

/**
 * Finishes the change that a crashed or failed writer left. Call it right after getting the write
 * lock, because nobody else is working on that change then.
 */
export async function finishUnfinishedChange(
  workspaceDir: string,
  disk: Disk = DISK,
): Promise<void> {
  const journal = journalPath(workspaceDir);
  const text = await textOrNull(journal);
  if (text === null) {
    // Halves of a file with a change, from a writer that stopped before it saved anything.
    for (const name of await readdir(dirname(journal)).catch(() => [])) {
      if (name.startsWith(`${JOURNAL}.`) && name.endsWith(".tmp")) {
        await unlink(join(dirname(journal), name)).catch(() => {});
      }
    }
    return;
  }
  try {
    const change = readPrepared(text);
    if (!change) {
      await setAside(disk, workspaceDir);
      return;
    }
    try {
      await finish(disk, workspaceDir, change);
    } catch (error) {
      if (!(error instanceof ChangedSincePreparation)) throw error;
      await setAside(disk, workspaceDir);
    }
  } catch (err) {
    throw new UnfinishedChangeError(workspaceDir, err);
  }
}

/** What a reader compares before and after it reads several files. */
export async function changeState(
  workspaceDir: string,
): Promise<{ readonly unfinished: boolean; readonly generation: string }> {
  // This order matters: a writer changes the generation before it deletes the file.
  const unfinished = await hasUnfinishedChange(workspaceDir);
  const generation = (await textOrNull(generationPath(workspaceDir))) ?? "";
  return { unfinished, generation };
}

export const isRecoveryActive = (workspaceDir: string): Promise<boolean> =>
  exists(activationPath(workspaceDir));

/**
 * Call it only while no program that writes without looking at the file with a change can write any
 * more.
 */
export async function activateRecovery(
  workspaceDir: string,
  disk: Disk = DISK,
): Promise<void> {
  await replaceDurably(
    disk,
    workspaceDir,
    resolve(activationPath(workspaceDir)),
    `${JSON.stringify({ formatVersion: 1, activatedAt: new Date().toISOString() }, null, 2)}\n`,
  );
}

/** While it is there, and its process runs, no new work is claimed. */
const handoffPath = (workspaceDir: string): string =>
  localPath(workspaceDir, "handoff.json");

export async function pauseClaims(
  workspaceDir: string,
): Promise<() => Promise<void>> {
  const path = handoffPath(workspaceDir);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify({ pid: process.pid }));
  return () => unlink(path).catch(() => {});
}

export async function areClaimsPaused(workspaceDir: string): Promise<boolean> {
  const text = await textOrNull(handoffPath(workspaceDir));
  if (!text) return false;
  try {
    process.kill((JSON.parse(text) as { readonly pid: number }).pid, 0);
    return true;
  } catch (err) {
    // It runs, but as another user. Otherwise it is gone, and left the file behind.
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}
