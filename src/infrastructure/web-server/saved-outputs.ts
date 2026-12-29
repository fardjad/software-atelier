/**
 * The full texts of shortened outputs. The web app gives an instance a folder for each, and deletes
 * it when nobody needs it any more. The instance writes the file into it.
 */
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  localPath,
  namesIn,
  outputsPlace,
} from "../adapters/persistence/local-files.ts";

/** Whose output it is. Without tasks, it belongs to the instance. */
export interface OutputOwner {
  readonly controller: string;
  readonly instance: string;
  readonly tasks: readonly string[];
}

export interface SavedOutput {
  readonly initiative: string;
  readonly dir: string;
  readonly owner: OutputOwner;
}

const OWNER_FILE = "owner.json";

export function createSavedOutputs(
  workspaceDir: string,
  /** Throws if the data of the initiative must not be changed. */
  mayWrite: (localName: string) => Promise<void>,
) {
  const place = outputsPlace(workspaceDir);

  return {
    async add(initiative: string, owner: OutputOwner): Promise<string> {
      await mayWrite(initiative);
      const dir = join(
        await localPath(place, initiative),
        randomUUID().slice(0, 8),
      );
      await mkdir(dir, { recursive: true, mode: 0o700 });
      await writeFile(join(dir, OWNER_FILE), JSON.stringify(owner), {
        mode: 0o600,
      });
      return dir;
    },

    async list(): Promise<readonly SavedOutput[]> {
      const found: SavedOutput[] = [];
      for (const initiative of await namesIn(place)) {
        const folder = { dir: join(place.dir, initiative) };
        for (const name of await namesIn(folder)) {
          const dir = join(folder.dir, name);
          try {
            const owner = JSON.parse(
              await readFile(join(dir, OWNER_FILE), "utf8"),
            ) as OutputOwner;
            found.push({ initiative, dir, owner });
          } catch {
            // It is being made right now. Nothing is written into it before this file.
          }
        }
      }
      return found;
    },

    async remove({ initiative, dir }: SavedOutput): Promise<void> {
      await mayWrite(initiative);
      await rm(dir, { recursive: true, force: true });
    },
  };
}
