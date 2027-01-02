import { rm } from "node:fs/promises";

const TRIES = 50;

/**
 * Deletes a folder of a test. A program that is just ending can still write there, and on Windows
 * it can have the folder open for a moment. Bun does not wait with `maxRetries`.
 */
export async function deleteFolder(path: string): Promise<void> {
  for (let i = 1; ; i++) {
    try {
      return await rm(path, { recursive: true, force: true });
    } catch (error) {
      if (i === TRIES) throw error;
      await Bun.sleep(100);
    }
  }
}
