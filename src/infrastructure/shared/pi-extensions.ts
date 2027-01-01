/**
 * The extensions in the setup of Pi of the user. It reads names and files only, and runs none of
 * their code, so the controller can list them.
 */
import { join, resolve } from "node:path";
import { DISK, type Disk } from "../adapters/persistence/disk.ts";

export interface PiExtension {
  /** The name of its file or folder, which is what the settings use. */
  readonly name: string;
  /** The files that Pi loads for it. */
  readonly paths: readonly string[];
}

const CODE = /\.[jt]s$/;

/** Also through a link, which can lead to nothing. */
const isFile = (disk: Disk, path: string): boolean => {
  try {
    disk.readNow(path);
    return true;
  } catch {
    return false;
  }
};

const indexOf = (disk: Disk, dir: string): string | undefined =>
  ["index.ts", "index.js"]
    .map((name) => join(dir, name))
    .find((path) => isFile(disk, path));

/** As Pi does it: the files that `package.json` names, or else the index. */
const filesOf = (disk: Disk, dir: string): readonly string[] => {
  let named: unknown;
  try {
    named = JSON.parse(disk.readNow(join(dir, "package.json"))).pi?.extensions;
  } catch {
    // Without one that can be read, only the index counts.
  }
  const found = (Array.isArray(named) ? named : []).flatMap((entry) => {
    if (typeof entry !== "string") return [];
    const path = resolve(dir, entry);
    const file = disk.isFolder(path) ? indexOf(disk, path) : path;
    return file && isFile(disk, file) ? [file] : [];
  });
  if (found.length > 0) return found;
  const index = indexOf(disk, dir);
  return index ? [index] : [];
};

/** `piDir` is the folder of Pi, such as `~/.pi/agent`. */
export function listExtensions(
  piDir: string,
  disk: Disk = DISK,
): readonly PiExtension[] {
  const dir = join(piDir, "extensions");
  let names: readonly string[];
  try {
    names = disk.listNow(dir);
  } catch {
    return [];
  }
  return [...names].sort().flatMap((name) => {
    const path = resolve(dir, name);
    const paths = disk.isFolder(path)
      ? filesOf(disk, path)
      : CODE.test(name) && isFile(disk, path)
        ? [path]
        : [];
    return paths.length > 0 ? [{ name, paths }] : [];
  });
}
