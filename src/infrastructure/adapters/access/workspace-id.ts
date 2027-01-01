/**
 * The random id of a workspace on this machine. Git ignores it, so a copy has another one, and so
 * has another project that is put in the same folder later.
 */
import { join } from "node:path";
import { type WorkspaceKey, workspaceKeyOf } from "../../../model/index.ts";
import { DISK, type Disk } from "../persistence/disk.ts";

const LOCAL = ".local";
const FILE = "workspace-id";
const ID = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/;

/** Null if the workspace has no id yet. Then nothing on this machine counts for it. */
export async function readWorkspaceKey(
  workspaceDir: string,
  disk: Disk = DISK,
): Promise<WorkspaceKey | null> {
  try {
    const folder = await disk.realPath(workspaceDir);
    const id = (await disk.read(join(folder, LOCAL, FILE))).trim();
    return ID.test(id) ? workspaceKeyOf(folder, id) : null;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

/** Saves an id if there is none. If two programs do this at once, both get the same one. */
export async function ensureWorkspaceKey(
  workspaceDir: string,
  disk: Disk = DISK,
): Promise<WorkspaceKey> {
  const existing = await readWorkspaceKey(workspaceDir, disk);
  if (existing) return existing;

  const local = join(workspaceDir, LOCAL);
  await disk.makeFolder(local);
  await disk.writeNew(join(local, ".gitignore"), "*\n!.gitignore\n");
  const path = join(local, FILE);
  await disk.writeNew(path, `${crypto.randomUUID()}\n`);
  const key = await readWorkspaceKey(workspaceDir, disk);
  if (!key) {
    throw new Error(`${path} has no valid id. Delete it and start again.`);
  }
  return key;
}
