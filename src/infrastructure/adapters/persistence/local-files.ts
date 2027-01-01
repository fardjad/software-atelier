/** Files and folders in `.local/` that belong to one initiative. Their names contain its local name. */
import { join } from "node:path";
import { findLocalName, idInLocalName } from "../../../model/index.ts";
import type { Disk } from "./disk.ts";
import type { WorkspaceFiles } from "./workspace-files.ts";

export interface LocalPlace {
  readonly dir: string;
  readonly prefix?: string;
  readonly suffix?: string;
}

export const runsPlace = (workspaceDir: string): LocalPlace => ({
  dir: join(workspaceDir, ".local", "agents", "runs"),
});
export const usagePlace = (workspaceDir: string): LocalPlace => ({
  dir: join(workspaceDir, ".local", "agents", "usage"),
  suffix: ".jsonl",
});
export const outputsPlace = (workspaceDir: string): LocalPlace => ({
  dir: join(workspaceDir, ".local", "agents", "outputs"),
});
export const changesPlace = (workspaceDir: string): LocalPlace => ({
  dir: join(workspaceDir, ".local", "agents", "changes"),
  prefix: "initiative-",
  suffix: ".index",
});
export const localInitiativesPlace = (workspaceDir: string): LocalPlace => ({
  dir: join(workspaceDir, ".local", "initiatives"),
});

const places = (workspaceDir: string): readonly LocalPlace[] =>
  [
    runsPlace,
    usagePlace,
    outputsPlace,
    changesPlace,
    localInitiativesPlace,
  ].map((place) => place(workspaceDir));

const pathIn = ({ dir, prefix = "", suffix = "" }: LocalPlace, name: string) =>
  join(dir, `${prefix}${name}${suffix}`);

type List = (dir: string) => Promise<readonly string[]>;

/** What the disk has now. */
export const listOn =
  (disk: Disk): List =>
  (dir) =>
    disk.list(dir).catch(() => []);

/**
 * The names in a place, with the local name of each initiative that has something there. The
 * repository passes its own `list`, so that it sees what a change wrote.
 */
export async function namesIn(
  { dir, prefix = "", suffix = "" }: LocalPlace,
  list: List,
): Promise<readonly string[]> {
  const files = await list(dir);
  return files
    .filter((f) => f.startsWith(prefix) && f.endsWith(suffix))
    .map((f) => f.slice(prefix.length, f.length - suffix.length));
}

/** Where the data of an initiative is, also if it still has the name with an earlier id. */
export async function localPath(
  place: LocalPlace,
  name: string,
  list: List,
): Promise<string> {
  const found = findLocalName(name, await namesIn(place, list));
  return pathIn(place, found ?? name);
}

/** Gives everything of an initiative the name with its id of now. */
export async function renameLocalFiles(
  workspaceDir: string,
  name: string,
  files: WorkspaceFiles,
): Promise<void> {
  const list: List = (dir) => files.list(dir);
  for (const place of places(workspaceDir)) {
    const before = findLocalName(name, await namesIn(place, list));
    if (!before || idInLocalName(before) === idInLocalName(name)) continue;
    await files.move(pathIn(place, before), pathIn(place, name));
  }
}

export async function deleteLocalFiles(
  workspaceDir: string,
  name: string,
  files: WorkspaceFiles,
): Promise<void> {
  const list: List = (dir) => files.list(dir);
  for (const place of places(workspaceDir)) {
    await files.removeTree(await localPath(place, name, list));
  }
}
