/**
 * The extensions in the setup of Pi of the user. It reads names and files only, and runs none of
 * their code, so the controller can list them.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

export interface PiExtension {
  /** The name of its file or folder, which is what the settings use. */
  readonly name: string;
  /** The files that Pi loads for it. */
  readonly paths: readonly string[];
}

const CODE = /\.[jt]s$/;

const kindOf = (path: string): "file" | "folder" | undefined => {
  try {
    return statSync(path).isDirectory() ? "folder" : "file";
  } catch {
    return undefined;
  }
};

const indexOf = (dir: string): string | undefined =>
  ["index.ts", "index.js"]
    .map((name) => join(dir, name))
    .find((path) => kindOf(path) === "file");

/** As Pi does it: the files that `package.json` names, or else the index. */
const filesOf = (dir: string): readonly string[] => {
  let named: unknown;
  try {
    named = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).pi
      ?.extensions;
  } catch {
    // Without one that can be read, only the index counts.
  }
  const found = (Array.isArray(named) ? named : []).flatMap((entry) => {
    if (typeof entry !== "string") return [];
    const path = resolve(dir, entry);
    const file = kindOf(path) === "folder" ? indexOf(path) : path;
    return file && kindOf(file) === "file" ? [file] : [];
  });
  if (found.length > 0) return found;
  const index = indexOf(dir);
  return index ? [index] : [];
};

/** `piDir` is the folder of Pi, such as `~/.pi/agent`. */
export function listExtensions(piDir: string): readonly PiExtension[] {
  const dir = join(piDir, "extensions");
  let names: readonly string[];
  try {
    names = readdirSync(dir);
  } catch {
    return [];
  }
  return [...names].sort().flatMap((name) => {
    const path = resolve(dir, name);
    const kind = kindOf(path);
    const paths =
      kind === "folder"
        ? filesOf(path)
        : kind === "file" && CODE.test(name)
          ? [path]
          : [];
    return paths.length > 0 ? [{ name, paths }] : [];
  });
}
