/**
 * On Windows, a program can keep others from a file while it has it open, such as an editor or a
 * virus scanner. That is usually over after a moment, so this waits for it.
 */
import { rename } from "node:fs/promises";
import { renameOverOpenFile } from "../../shared/windows.ts";

const isWindows = process.platform === "win32";

const WAITS_MS = 2000;
const LONGEST_PAUSE_MS = 50;

const isInUse = (error: unknown): boolean =>
  ["EPERM", "EACCES", "EBUSY"].includes(
    (error as NodeJS.ErrnoException).code ?? "",
  );

/** Tries it again for a while if another program keeps it from this file. */
export async function onceFree<T>(
  path: string,
  act: () => Promise<T>,
): Promise<T> {
  if (!isWindows) return act();
  const end = performance.now() + WAITS_MS;
  for (let pause = 1; ; pause = Math.min(pause * 2, LONGEST_PAUSE_MS)) {
    try {
      return await act();
    } catch (error) {
      if (!isInUse(error)) throw error;
      if (performance.now() > end) {
        const { code } = error as NodeJS.ErrnoException;
        throw Object.assign(
          new Error(
            `${code}: Windows does not let Atelier use ${path}. Another program has it open, or you may not change it. Close that program and try again.`,
            { cause: error },
          ),
          { code, path },
        );
      }
    }
    await Bun.sleep(pause);
  }
}

/** Like `rename`, also if another program has the file open that it replaces. */
export const replaceOpen = (from: string, to: string): Promise<void> =>
  isWindows
    ? onceFree(to, async () => {
        // What it cannot do, the usual way may be able to, and its error says what is wrong.
        if (!renameOverOpenFile(from, to)) await rename(from, to);
      })
    : rename(from, to);
