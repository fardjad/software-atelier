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
import type { Entry, TaskGroup } from "./model.ts";

/** Older ones are deleted. */
export const MAX_KEPT = 200;

export interface RunHistory {
  /** The groups of an initiative, with the oldest first. */
  readonly list: (initiativeId: string) => Promise<readonly TaskGroup[]>;
  readonly save: (initiativeId: string, group: TaskGroup) => Promise<void>;
  readonly add: (
    initiativeId: string,
    groupId: string,
    entries: readonly Entry[],
  ) => Promise<void>;
  /** Null if there is no record. */
  readonly read: (
    initiativeId: string,
    groupId: string,
  ) => Promise<readonly Entry[] | null>;
}

/** Ids come from other processes and become the names of files. */
const isId = (id: string) => /^[\w-]+$/.test(id);

export function createRunHistory(
  workspaceDir: string,
  /** Throws if this program must not write into the workspace. */
  checkVersions: () => Promise<void> = async () => {},
): RunHistory {
  const root = join(workspaceDir, ".local", "agents", "runs");
  /** Everything about a group happens in order. */
  const queues = new Map<string, Promise<unknown>>();

  const inOrder = <T>(
    initiativeId: string,
    groupId: string,
    work: (path: string) => Promise<T>,
  ): Promise<T> => {
    if (!isId(initiativeId) || !isId(groupId)) {
      return Promise.reject(new Error(`"${groupId}" is not an id.`));
    }
    const path = join(root, initiativeId, groupId);
    const next = (queues.get(path) ?? Promise.resolve()).then(() => work(path));
    const settled = next
      .catch(() => {})
      .then(() => {
        if (queues.get(path) === settled) queues.delete(path);
      });
    queues.set(path, settled);
    return next;
  };

  return {
    list: async (initiativeId) => {
      if (!isId(initiativeId)) return [];
      const dir = join(root, initiativeId);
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
        await inOrder(initiativeId, old.id, async (path) => {
          await rm(`${path}.json`, { force: true });
          await rm(`${path}.jsonl`, { force: true });
        });
      }
      return sorted;
    },

    save: (initiativeId, group) =>
      inOrder(initiativeId, group.id, async (path) => {
        await checkVersions();
        await mkdir(join(root, initiativeId), { recursive: true });
        // Nobody may read half of it.
        await writeFile(`${path}.tmp`, JSON.stringify(group));
        await rename(`${path}.tmp`, `${path}.json`);
      }),

    add: (initiativeId, groupId, entries) =>
      inOrder(initiativeId, groupId, async (path) => {
        await checkVersions();
        await mkdir(join(root, initiativeId), { recursive: true });
        await appendFile(
          `${path}.jsonl`,
          entries.map((e) => `${JSON.stringify(e)}\n`).join(""),
        );
      }),

    read: (initiativeId, groupId) =>
      inOrder(initiativeId, groupId, async (path) => {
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
