/** Files and folders in `.local/` that belong to one initiative. Their names contain its local name. */
import { readdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { findLocalName, idInLocalName } from "../../model/index.ts";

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

/** The names in a place, with the local name of each initiative that has something there. */
export async function namesIn({
  dir,
  prefix = "",
  suffix = "",
}: LocalPlace): Promise<readonly string[]> {
  const files = await readdir(dir).catch(() => [] as string[]);
  return files
    .filter((f) => f.startsWith(prefix) && f.endsWith(suffix))
    .map((f) => f.slice(prefix.length, f.length - suffix.length));
}

/** Where the data of an initiative is, also if it still has the name with an earlier id. */
export async function localPath(
  place: LocalPlace,
  name: string,
): Promise<string> {
  return pathIn(place, findLocalName(name, await namesIn(place)) ?? name);
}

/** Gives everything of an initiative the name with its id of now. */
export async function renameLocalFiles(
  workspaceDir: string,
  name: string,
): Promise<void> {
  for (const place of places(workspaceDir)) {
    const before = findLocalName(name, await namesIn(place));
    if (!before || idInLocalName(before) === idInLocalName(name)) continue;
    await rename(pathIn(place, before), pathIn(place, name));
  }
}

export async function deleteLocalFiles(
  workspaceDir: string,
  name: string,
): Promise<void> {
  for (const place of places(workspaceDir)) {
    await rm(await localPath(place, name), { recursive: true, force: true });
  }
}
