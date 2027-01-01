/**
 * Whether a project brings skills or MCP servers. They can run programs, so agents only get them
 * after an admin trusts the project.
 */
import { dirname, join } from "node:path";
import { account } from "./account.ts";
import { DISK, type Disk } from "./persistence/disk.ts";

const NEEDS_TRUST = ["skills", "mcp.json", "prompts", "SYSTEM.md"].map((name) =>
  join(".pi", name),
);

const hasContent = async (disk: Disk, path: string): Promise<boolean> => {
  if (!disk.kind(path)) return false;
  // An empty folder is nothing to ask about.
  return await disk.list(path).then(
    (names) => names.length > 0,
    () => true,
  );
};

export async function needsTrust(
  folder: string,
  disk: Disk = DISK,
): Promise<boolean> {
  const cwd = await disk.realPath(folder);
  for (const name of NEEDS_TRUST) {
    if (await hasContent(disk, join(cwd, name))) return true;
  }
  // Pi looks for shared skills in the folders above as well, up to the repository.
  for (let dir = cwd; dir !== account()?.home; dir = dirname(dir)) {
    if (await hasContent(disk, join(dir, ".agents", "skills"))) return true;
    if (disk.kind(join(dir, ".git")) || dir === dirname(dir)) break;
  }
  return false;
}
