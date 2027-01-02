import { stat } from "node:fs/promises";
import { join } from "node:path";
import { DOTENV_PATH } from "../shared/dotenv.ts";

/**
 * File systems take the time from a clock that moves in steps of up to 10 ms. The time of a file
 * can therefore be a little earlier than that of `Date.now()` before it was written.
 */
const CLOCK_STEP_MS = 10;

/** Nothing if there is no Git on this machine. */
async function changedFiles(dir: string): Promise<string> {
  try {
    const git = Bun.spawn(
      ["git", "ls-files", "-z", "-m", "-o", "--exclude-standard"],
      { cwd: dir, stdout: "pipe", stderr: "ignore", timeout: 10_000 },
    );
    return await new Response(git.stdout).text();
  } catch {
    return "";
  }
}

/** The files in a Git repository that changed after this time and are not committed. */
export async function filesChangedSince(
  dir: string,
  since: number,
): Promise<readonly string[]> {
  const names = new Set((await changedFiles(dir)).split("\0"));
  const changed = await Promise.all(
    [...names].map(async (name) => {
      if (!name || DOTENV_PATH.test(name)) return [];
      const info = await stat(join(dir, name)).catch(() => null);
      // Git lists a deleted file as changed, and nobody knows since when.
      return !info || info.mtimeMs >= since - CLOCK_STEP_MS ? [name] : [];
    }),
  );
  return changed.flat().sort();
}
