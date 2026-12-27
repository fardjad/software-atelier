import { stat } from "node:fs/promises";
import { join } from "node:path";
import { DOTENV_PATH } from "../dotenv.ts";

/** The files in a Git repository that changed after this time and are not committed. */
export async function filesChangedSince(
  dir: string,
  since: number,
): Promise<readonly string[]> {
  const git = Bun.spawn(
    ["git", "ls-files", "-z", "-m", "-o", "--exclude-standard"],
    { cwd: dir, stdout: "pipe", stderr: "ignore", timeout: 10_000 },
  );
  const names = new Set((await new Response(git.stdout).text()).split("\0"));
  const changed = await Promise.all(
    [...names].map(async (name) => {
      if (!name || DOTENV_PATH.test(name)) return [];
      const info = await stat(join(dir, name)).catch(() => null);
      // Git lists a deleted file as changed, and nobody knows since when.
      return !info || info.mtimeMs >= since ? [name] : [];
    }),
  );
  return changed.flat().sort();
}
