/**
 * The random id of a workspace on this machine. Git ignores it, so a copy has another one, and so
 * has another project that is put in the same folder later.
 */
import {
  link,
  mkdir,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { type WorkspaceKey, workspaceKeyOf } from "../../../model/index.ts";

const LOCAL = ".local";
const FILE = "workspace-id";
const ID = /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/;

/** Null if the workspace has no id yet. Then nothing on this machine counts for it. */
export async function readWorkspaceKey(
  workspaceDir: string,
): Promise<WorkspaceKey | null> {
  try {
    const folder = await realpath(workspaceDir);
    const id = (await readFile(join(folder, LOCAL, FILE), "utf8")).trim();
    return ID.test(id) ? workspaceKeyOf(folder, id) : null;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}

/** Saves an id if there is none. If two programs do this at once, both get the same one. */
export async function ensureWorkspaceKey(
  workspaceDir: string,
): Promise<WorkspaceKey> {
  const local = join(workspaceDir, LOCAL);
  await mkdir(local, { recursive: true });
  await writeFile(join(local, ".gitignore"), "*\n!.gitignore\n", {
    flag: "wx",
  }).catch(ignoreExisting);
  const existing = await readWorkspaceKey(workspaceDir);
  if (existing) return existing;

  const path = join(local, FILE);
  const temporary = `${path}.${crypto.randomUUID()}.tmp`;
  try {
    await writeFile(temporary, `${crypto.randomUUID()}\n`);
    // Unlike a rename, it does not replace the id of another program.
    await link(temporary, path).catch(ignoreExisting);
  } finally {
    await rm(temporary, { force: true });
  }
  const key = await readWorkspaceKey(workspaceDir);
  if (!key) {
    throw new Error(`${path} has no valid id. Delete it and start again.`);
  }
  return key;
}

function ignoreExisting(err: NodeJS.ErrnoException): void {
  if (err.code !== "EEXIST") throw err;
}
