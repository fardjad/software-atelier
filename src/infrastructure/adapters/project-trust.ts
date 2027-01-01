/**
 * Whether a project brings skills or MCP servers. They can run programs, so agents only get them
 * after an admin trusts the project.
 */
import { existsSync } from "node:fs";
import { readdir, realpath } from "node:fs/promises";
import { dirname, join } from "node:path";
import { account } from "./account.ts";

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

export async function needsTrust(folder: string): Promise<boolean> {
  const cwd = await realpath(folder);
  for (const name of NEEDS_TRUST) {
    if (await hasContent(join(cwd, name))) return true;
  }
  // Pi looks for shared skills in the folders above as well, up to the repository.
  for (let dir = cwd; dir !== account()?.home; dir = dirname(dir)) {
    if (await hasContent(join(dir, ".agents", "skills"))) return true;
    if (existsSync(join(dir, ".git")) || dir === dirname(dir)) break;
  }
  return false;
}
