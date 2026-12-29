/**
 * Keeps what the agents did on this machine, one task group in each pair of files: what the lists
 * show, and a record that only grows. Git ignores the folder.
 */
import {
  appendFile,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { localPath, runsPlace } from "../adapters/persistence/local-files.ts";
import type { Entry, TaskGroup } from "../protocol/agents.ts";

/** Older ones are deleted. */
export const MAX_KEPT = 200;

/** Each `initiative` here is a local name. */
export interface RunHistory {
  /** The groups of an initiative, with the oldest first. */
  readonly list: (initiative: string) => Promise<readonly TaskGroup[]>;
  readonly save: (initiative: string, group: TaskGroup) => Promise<void>;
  readonly add: (
    initiative: string,
    groupId: string,
    entries: readonly Entry[],
  ) => Promise<void>;
  /** Null if there is no record. */
  readonly read: (
    initiative: string,
    groupId: string,
  ) => Promise<readonly Entry[] | null>;
}

/** Ids come from other processes and become the names of files. */
const isId = (id: string) => /^[\w-]+$/.test(id);

export function createRunHistory(
  workspaceDir: string,
  /** Throws if nothing may be saved for this initiative. */
  mayWrite: (initiative: string) => Promise<void> = async () => {},
): RunHistory {
  const place = runsPlace(workspaceDir);
  /** Everything about a group happens in order. */
  const queues = new Map<string, Promise<unknown>>();

  const inOrder = <T>(
    initiative: string,
    groupId: string,
    work: (path: string, dir: string) => Promise<T>,
  ): Promise<T> => {
    if (!isId(initiative) || !isId(groupId)) {
      return Promise.reject(new Error(`"${groupId}" is not an id.`));
    }
    const path = join(initiative, groupId);
    const next = (queues.get(path) ?? Promise.resolve()).then(async () => {
      const dir = await localPath(place, initiative);
      return work(join(dir, groupId), dir);
    });
    const settled = next
      .catch(() => {})
      .then(() => {
        if (queues.get(path) === settled) queues.delete(path);
      });
    queues.set(path, settled);
    return next;
  };

  return {
    list: async (initiative) => {
      if (!isId(initiative)) return [];
      const dir = await localPath(place, initiative);
      const names = (await readdir(dir).catch(() => [])).filter((n) =>
        n.endsWith(".json"),
      );
      const groups = await Promise.all(
        names.map(async (name) => {
          try {
            return [
              JSON.parse(await readFile(join(dir, name), "utf8")) as TaskGroup,
            ];
          } catch {
            return [];
          }
        }),
      );
      const sorted = groups
        .flat()
        .sort((a, b) => (a.startedAt ?? 0) - (b.startedAt ?? 0));
      for (const old of sorted.splice(0, sorted.length - MAX_KEPT)) {
        await inOrder(initiative, old.id, async (path) => {
          await rm(`${path}.json`, { force: true });
          await rm(`${path}.jsonl`, { force: true });
        });
      }
      return sorted;
    },

    save: (initiative, group) =>
      inOrder(initiative, group.id, async (path, dir) => {
        await mayWrite(initiative);
        await mkdir(dir, { recursive: true });
        // Nobody may read half of it.
        await writeFile(`${path}.tmp`, JSON.stringify(group));
        await rename(`${path}.tmp`, `${path}.json`);
      }),

    add: (initiative, groupId, entries) =>
      inOrder(initiative, groupId, async (path, dir) => {
        await mayWrite(initiative);
        await mkdir(dir, { recursive: true });
        await appendFile(
          `${path}.jsonl`,
          entries.map((e) => `${JSON.stringify(e)}\n`).join(""),
        );
      }),

    read: (initiative, groupId) =>
      inOrder(initiative, groupId, async (path) => {
        if (!(await stat(`${path}.jsonl`).catch(() => null))) return null;
        const text = await readFile(`${path}.jsonl`, "utf8");
        return text.split("\n").flatMap((line) => {
          try {
            return line ? [JSON.parse(line) as Entry] : [];
          } catch {
            // The computer stopped in the middle of a line.
            return [];
          }
        });
      }),
  };
}
