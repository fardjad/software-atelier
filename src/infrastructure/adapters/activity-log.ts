/** Keeps who changed what, with one line for each change. */
import { dirname, join } from "node:path";
import type { ActivityEntry } from "../../model/index.ts";
import { DISK, type Disk } from "./persistence/disk.ts";

export class ActivityLog {
  readonly #path: string;

  readonly #disk: Disk;

  constructor(path: string, disk: Disk = DISK) {
    this.#path = path;
    this.#disk = disk;
  }

  /** What it is about is saved already, so a problem with the log must not look like a failure. */
  async add(entry: ActivityEntry): Promise<void> {
    try {
      await this.#disk.makeFolder(dirname(this.#path), 0o700);
      // Starts with a new line, because the last one can be incomplete.
      await this.#disk.append(this.#path, `\n${JSON.stringify(entry)}`);
    } catch (err) {
      console.error(
        `Atelier could not write who changed what to ${this.#path}: ${err instanceof Error ? err.message : err}`,
      );
    }
  }

  /** The oldest one first. */
  async read(): Promise<readonly ActivityEntry[]> {
    const text = await this.#disk.read(this.#path).catch(() => "");
    return text.split("\n").flatMap((line) => {
      if (!line) return [];
      try {
        return [JSON.parse(line) as ActivityEntry];
      } catch {
        // The computer stopped in the middle of a line.
        return [];
      }
    });
  }
}

/** Of the content of a workspace. */
export const workspaceActivity = (
  workspaceDir: string,
  disk?: Disk,
): ActivityLog =>
  new ActivityLog(join(workspaceDir, ".local", "activity.jsonl"), disk);

/**
 * Of people, keys, and saved keys of providers. It is beside the registry, so that an agent that
 * works in the project does not change it by accident.
 */
export const accessActivity = (
  configFolder: string,
  disk?: Disk,
): ActivityLog => new ActivityLog(join(configFolder, "access-log.jsonl"), disk);
