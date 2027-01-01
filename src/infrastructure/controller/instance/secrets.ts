/**
 * Keeps the file tools away from `.env` files, from where Atelier keeps logins, and from the files
 * of the workspace, which only its tools change. A shell can still open all of them. Pi runs the
 * hooks of extensions that the user turned on before these, so they see what those made of an input.
 */
import { homedir } from "node:os";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { Disk } from "../../adapters/persistence/disk.ts";
import { isSecretDotenv } from "../../shared/dotenv.ts";

const DOTENV =
  "Atelier does not let agents open .env files, because they can hold secrets. Ask the user for the names that you need, or look for a template such as .env.example.";
const PRIVATE =
  "Atelier does not let agents open this folder, because it has the logins of the user.";
const WORKSPACE =
  "Atelier does not let agents write files in its workspace. Use the tools of Atelier to change pages and records.";

const FILE_TOOLS = new Set(["read", "edit", "write", "grep", "find", "ls"]);
const WRITING_TOOLS = new Set(["edit", "write"]);

/** Turns a `file://` URL (including percent-encoded characters) into a filesystem path. */
const normalizePath = (raw: string): string => {
  if (!/^file:/i.test(raw)) return raw;
  try {
    return fileURLToPath(raw);
  } catch {
    try {
      return decodeURIComponent(raw.replace(/^file:\/\//i, ""));
    } catch {
      return raw;
    }
  }
};

/** Where a path leads, through links. The end of it does not have to exist. */
async function placeOf(disk: Disk, path: string): Promise<string> {
  try {
    return await disk.realPath(path);
  } catch {
    const parent = dirname(path);
    return parent === path
      ? path
      : join(await placeOf(disk, parent), basename(path));
  }
}

const isIn = (path: string, folder: string): boolean => {
  const inside = relative(folder, path);
  return (
    inside === "" ||
    (inside !== ".." && !inside.startsWith(`..${sep}`) && !isAbsolute(inside))
  );
};

/** The file at the start of a line in the results of a search. */
const FOUND_IN = /^(.+?)[:-]\d+[:-] /;

export interface GuardedFolders {
  /** Nobody reads or writes there. */
  readonly privateDirs: readonly string[];
  /** Files there are only written where extensions are, which somebody has to allow. */
  readonly workspaceDir: string;
}

export function protectFiles(folders: GuardedFolders, disk: Disk) {
  const places = (async () => ({
    privateDirs: await Promise.all(
      folders.privateDirs.map((folder) => placeOf(disk, folder)),
    ),
    workspaceDir: await placeOf(disk, folders.workspaceDir),
  }))();

  /** Why a tool may not open this path, or undefined. */
  const problemWith = async (
    raw: string,
    cwd: string,
    writes: boolean,
  ): Promise<string | undefined> => {
    const path = normalizePath(raw).replace(/^~(?=[\\/]|$)/, homedir());
    const place = await placeOf(disk, resolve(cwd, path));
    if (isSecretDotenv(path) || isSecretDotenv(place)) return DOTENV;
    const { privateDirs, workspaceDir } = await places;
    const extensionsDir = join(workspaceDir, "extensions");
    if (privateDirs.some((folder) => isIn(place, folder))) return PRIVATE;
    return writes && isIn(place, workspaceDir) && !isIn(place, extensionsDir)
      ? WORKSPACE
      : undefined;
  };

  return (pi: ExtensionAPI): void => {
    pi.on("tool_call", async ({ toolName, input }, ctx) => {
      if (!FILE_TOOLS.has(toolName)) return undefined;
      // The tool runs later. An extension must not change the path from here on.
      Object.freeze(input);
      const { path, file_path, glob } = input as Record<string, unknown>;
      const writes = WRITING_TOOLS.has(toolName);
      for (const given of [path, file_path, glob]) {
        if (typeof given !== "string") continue;
        const reason = await problemWith(
          given.replace(/^@/, ""),
          ctx.cwd,
          writes,
        );
        if (reason) return { block: true, reason };
      }
      return undefined;
    });
    // A search through a folder also finds them.
    pi.on("tool_result", async ({ toolName, input, content }, ctx) => {
      if (toolName !== "grep") return undefined;
      // For a single file, the results only have its name, which was checked above.
      const base = (input as { readonly path?: string }).path ?? ".";
      const isFine = async (line: string) => {
        const file = FOUND_IN.exec(line)?.[1];
        return (
          !file ||
          !(await problemWith(resolve(ctx.cwd, base, file), ctx.cwd, false))
        );
      };
      const fineLines = async (text: string) => {
        const lines = text.split("\n");
        const fine = await Promise.all(lines.map(isFine));
        return lines.filter((_, i) => fine[i]).join("\n");
      };
      return {
        content: await Promise.all(
          content.map(async (part) =>
            part.type === "text"
              ? { ...part, text: await fineLines(part.text) }
              : part,
          ),
        ),
      };
    });
  };
}
