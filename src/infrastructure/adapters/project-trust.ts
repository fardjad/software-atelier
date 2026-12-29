/**
 * Whether the user trusts a project. Its skills and MCP servers can run programs, so agents only
 * get them afterwards. The answer is kept outside the project, which could bring its own otherwise.
 */
import { existsSync } from "node:fs";
import {
  mkdir,
  readdir,
  readFile,
  realpath,
  writeFile,
} from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export interface ProjectTrust {
  /** Null if the project brings nothing that needs trust. */
  readonly state: () => "asks" | "trusted" | "untrusted" | null;
  readonly answer: (trusted: boolean) => Promise<void>;
}

const NEEDS_TRUST = ["skills", "mcp.json", "prompts", "SYSTEM.md"].map((name) =>
  join(".pi", name),
);

const hasContent = async (path: string): Promise<boolean> => {
  if (!existsSync(path)) return false;
  // An empty folder is nothing to ask about.
  return await readdir(path).then(
    (names) => names.length > 0,
    () => true,
  );
};

async function needsTrust(cwd: string): Promise<boolean> {
  for (const name of NEEDS_TRUST) {
    if (await hasContent(join(cwd, name))) return true;
  }
  // Pi looks for shared skills in the folders above as well, up to the repository.
  for (let dir = cwd; dir !== homedir(); dir = dirname(dir)) {
    if (await hasContent(join(dir, ".agents", "skills"))) return true;
    if (existsSync(join(dir, ".git")) || dir === dirname(dir)) break;
  }
  return false;
}

export const trustFile = (
  env: Readonly<Record<string, string | undefined>> = process.env,
): string =>
  join(
    env.XDG_CONFIG_HOME ??
      (process.platform === "win32" && env.APPDATA
        ? env.APPDATA
        : join(homedir(), ".config")),
    "atelier",
    "trusted-projects.json",
  );

export async function openProjectTrust(
  cwd: string,
  file: string = trustFile(),
): Promise<ProjectTrust> {
  const project = await realpath(cwd);
  const read = async (): Promise<Record<string, boolean>> => {
    try {
      return JSON.parse(await readFile(file, "utf8")) as Record<
        string,
        boolean
      >;
    } catch {
      return {};
    }
  };
  const needed = await needsTrust(project);
  let answer = (await read())[project];
  return {
    state: () =>
      !needed
        ? null
        : answer === undefined
          ? "asks"
          : answer
            ? "trusted"
            : "untrusted",
    answer: async (trusted) => {
      answer = trusted;
      await mkdir(dirname(file), { recursive: true });
      await writeFile(
        file,
        `${JSON.stringify({ ...(await read()), [project]: trusted }, null, 2)}\n`,
      );
    },
  };
}
