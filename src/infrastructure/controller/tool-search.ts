/**
 * Looks for the programs that Pi needs, in the same places and in the same order as Pi
 * (`utils/shell.js` and `utils/tools-manager.js`), because the controller does not load Pi.
 */
import { accessSync } from "node:fs";
import { win32 } from "node:path";
import { systemName } from "../adapters/system-name.ts";
import type { NeededTool, ToolSearch } from "../shared/needed-tools.ts";
import { savedPath } from "../shared/windows.ts";

export interface SearchedMachine {
  readonly platform: NodeJS.Platform;
  /** The `PATH` in it gets the folders that were added since this program started. */
  readonly env: Record<string, string | undefined>;
  /** The first program with this name in the folders of `path`. */
  readonly which: (name: string, path: string) => string | null;
  readonly exists: (path: string) => boolean;
  /** What a command prints, or "" if it fails. */
  readonly run: (command: readonly string[]) => Promise<string>;
  /** The `Path` that new programs get on Windows. */
  readonly savedPath: () => string;
}

const THIS_MACHINE: SearchedMachine = {
  platform: process.platform,
  env: process.env,
  which: (name, path) => Bun.which(name, { PATH: path }),
  // Windows can start programs of its store that `existsSync` does not find.
  exists: (path) => {
    try {
      accessSync(path);
      return true;
    } catch {
      return false;
    }
  },
  run: async (command) => {
    try {
      const child = Bun.spawn([...command], {
        stdout: "pipe",
        stderr: "ignore",
        timeout: 5_000,
        windowsHide: true,
      });
      const text = await new Response(child.stdout).text();
      return (await child.exited) === 0 ? text : "";
    } catch {
      return "";
    }
  },
  savedPath,
};

/** This `bash.exe` starts WSL. Atelier cannot end or pause what runs there. */
const isOfWsl = (path: string): boolean =>
  /\\(system32|sysnative|windowsapps)\\/i.test(win32.normalize(path));

const foldersOf = (path: string): readonly string[] =>
  path.split(";").filter(Boolean);

const sameFolder = (path: string): string =>
  win32.normalize(path).replace(/\\$/, "").toLowerCase();

export function createToolSearch(
  machine: SearchedMachine = THIS_MACHINE,
  system = (): string => systemName(),
): ToolSearch {
  const { env, exists, run } = machine;
  const isWindows = machine.platform === "win32";
  const which = (name: string) =>
    machine.which(isWindows ? `${name}.exe` : name, env.PATH ?? "");

  /** A program on Windows keeps the `PATH` that it started with. */
  const addNewFolders = () => {
    const own = foldersOf(env.PATH ?? "");
    const known = new Set(own.map(sameFolder));
    const added = foldersOf(machine.savedPath()).filter(
      (folder) => !known.has(sameFolder(folder)),
    );
    if (added.length > 0) env.PATH = [...own, ...added].join(";");
  };

  const hasGitBash = async (): Promise<boolean> => {
    const places = [env.ProgramFiles, env["ProgramFiles(x86)"]].flatMap(
      (folder) => (folder ? [`${folder}\\Git\\bin\\bash.exe`] : []),
    );
    if (places.some(exists)) return true;
    const git = which("git");
    if (git) {
      const shell = win32.normalize(
        (await run([git, "var", "GIT_SHELL_PATH"])).trim(),
      );
      const root = /^(.*\\)usr\\bin\\sh\.exe$/i.exec(shell)?.[1];
      if (root && exists(`${root}bin\\bash.exe`)) return true;
    }
    const bash = which("bash");
    return bash !== null && !isOfWsl(bash);
  };

  return {
    system,
    missing: async () => {
      if (isWindows) addNewFolders();
      const found: Readonly<Record<NeededTool, boolean>> = {
        shell: isWindows
          ? await hasGitBash()
          : exists("/bin/bash") || Boolean(which("bash") ?? which("sh")),
        ripgrep: which("rg") !== null,
        fd: (which("fd") ?? which("fdfind")) !== null,
      };
      return (["shell", "ripgrep", "fd"] as const).filter((t) => !found[t]);
    },
  };
}
