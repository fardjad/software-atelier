/** Keeps who changed what, with one line for each change. */
import { appendFile, mkdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { ActivityEntry } from "../../model/index.ts";

export class ActivityLog {
  readonly #path: string;

  constructor(path: string) {
    this.#path = path;
  }

  /** What it is about is saved already, so a problem with the log must not look like a failure. */
  async add(entry: ActivityEntry): Promise<void> {
    try {
      await mkdir(dirname(this.#path), { recursive: true, mode: 0o700 });
      // Starts with a new line, because the last one can be incomplete.
      await appendFile(this.#path, `\n${JSON.stringify(entry)}`, {
        mode: 0o600,
      });
    } catch (err) {
      console.error(
        `Atelier could not write who changed what to ${this.#path}: ${err instanceof Error ? err.message : err}`,
      );
    }
  }

  /** The oldest one first. */
  async read(): Promise<readonly ActivityEntry[]> {
    const text = await readFile(this.#path, "utf8").catch(() => "");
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
export const workspaceActivity = (workspaceDir: string): ActivityLog =>
  new ActivityLog(join(workspaceDir, ".local", "activity.jsonl"));

/**
 * Of people, keys, and saved keys of providers. It is beside the registry, so that an agent that
 * works in the project does not change it by accident.
 */
export const accessActivity = (configFolder: string): ActivityLog =>
  new ActivityLog(join(configFolder, "access-log.jsonl"));
