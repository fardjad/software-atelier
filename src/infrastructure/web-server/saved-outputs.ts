/**
 * The full texts of shortened outputs. The web app gives an instance a folder for each, and deletes
 * it when nobody needs it any more. The instance writes the file into it.
 */
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import type { Disk } from "../adapters/persistence/disk.ts";
import {
  listOn,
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
  disk: Disk,
  /** Throws if the data of the initiative must not be changed. */
  mayWrite: (localName: string) => Promise<void>,
) {
  const place = outputsPlace(workspaceDir);
  const list = listOn(disk);

  return {
    async add(initiative: string, owner: OutputOwner): Promise<string> {
      await mayWrite(initiative);
      const dir = join(
        await localPath(place, initiative, list),
        randomUUID().slice(0, 8),
      );
      await disk.makeFolder(dir, 0o700);
      await disk.write(join(dir, OWNER_FILE), JSON.stringify(owner), 0o600);
      return dir;
    },

    async list(): Promise<readonly SavedOutput[]> {
      const found: SavedOutput[] = [];
      for (const initiative of await namesIn(place, list)) {
        const folder = { dir: join(place.dir, initiative) };
        for (const name of await namesIn(folder, list)) {
          const dir = join(folder.dir, name);
          try {
            const owner = JSON.parse(
              await disk.read(join(dir, OWNER_FILE)),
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
      await disk.removeTree(dir);
    },
  };
}
