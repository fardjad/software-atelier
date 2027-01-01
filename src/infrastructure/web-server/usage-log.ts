/**
 * Keeps what every request to a model used, with one line for each request. All totals come from
 * these lines, so they always agree. The files stay on this machine.
 */

import { timeInLocalName } from "../../model/index.ts";
import type { Disk } from "../adapters/persistence/disk.ts";
import {
  listOn,
  localPath,
  usagePlace,
} from "../adapters/persistence/local-files.ts";
import { type AgentsUsage, NO_USAGE, type Totals } from "../protocol/agents.ts";
import type { UsageEntry } from "../protocol/controller.ts";

/** The user allowed more for one day. */
interface Allowance {
  readonly at: string;
  readonly allowed: number;
}

/** Each `initiative` here is a local name. */
export interface UsageLog {
  readonly add: (initiative: string, entry: UsageEntry) => Promise<void>;
  readonly allow: (initiative: string, amount: number) => Promise<void>;
  readonly read: (initiative: string) => Promise<AgentsUsage>;
}

/** The day on the clock of this machine, and not in UTC. */
const dayOf = (at: number): string => new Date(at).toDateString();

const plus = (totals: Totals | undefined, entry: UsageEntry): Totals => ({
  cost: (totals?.cost ?? 0) + (entry.cost ?? 0),
  unknown: (totals?.unknown ?? 0) + (entry.cost === null ? 1 : 0),
  requests: (totals?.requests ?? 0) + 1,
  input: (totals?.input ?? 0) + entry.input,
  cached: (totals?.cached ?? 0) + entry.cached,
  output: (totals?.output ?? 0) + entry.output,
});

export function createUsageLog(
  workspaceDir: string,
  disk: Disk,
  /** Throws if nothing may be saved for this initiative. */
  mayWrite: (initiative: string) => Promise<void> = async () => {},
): UsageLog {
  const place = usagePlace(workspaceDir);
  const pathOf = (initiative: string) =>
    localPath(place, initiative, listOn(disk));
  /** By the time in the local name, because an initiative can get another id. */
  const keyOf = (initiative: string) =>
    timeInLocalName(initiative) ?? initiative;
  const known = new Map<string, Promise<AgentsUsage>>();
  let writing: Promise<unknown> = Promise.resolve();

  /** Starts again at zero when the day of `at` is a new one. */
  const onDay = (usage: AgentsUsage, at: number): AgentsUsage =>
    usage.day === dayOf(at)
      ? usage
      : { ...usage, day: dayOf(at), today: 0, allowedToday: 0 };

  const count = (
    before: AgentsUsage,
    line: UsageEntry | Allowance,
  ): AgentsUsage => {
    const usage = onDay(before, Date.parse(line.at));
    if ("allowed" in line) {
      return { ...usage, allowedToday: usage.allowedToday + line.allowed };
    }
    return {
      ...usage,
      today: usage.today + (line.cost ?? 0),
      total: plus(usage.total, line),
      roles: {
        ...usage.roles,
        [line.roleId]: plus(usage.roles[line.roleId], line),
      },
    };
  };

  const load = async (initiative: string): Promise<AgentsUsage> => {
    const text = await disk.read(await pathOf(initiative)).catch(() => "");
    let usage = NO_USAGE;
    for (const line of text.split("\n")) {
      if (!line) continue;
      try {
        usage = count(usage, JSON.parse(line) as UsageEntry | Allowance);
      } catch {
        // The computer stopped in the middle of a line.
      }
    }
    return usage;
  };

  const write = async (initiative: string, line: UsageEntry | Allowance) => {
    const before = known.get(keyOf(initiative)) ?? load(initiative);
    // Count it at once, so that a limit does not depend on the disk.
    known.set(
      keyOf(initiative),
      before.then((usage) => count(usage, line)),
    );
    await before;
    writing = writing
      .catch(() => {})
      .then(async () => {
        await mayWrite(initiative);
        await disk.makeFolder(place.dir);
        // Starts with a new line, because the last one can be incomplete.
        await disk.append(
          await pathOf(initiative),
          `\n${JSON.stringify(line)}`,
        );
      });
    await writing;
  };

  return {
    add: write,
    allow: (initiative, amount) =>
      write(initiative, { at: new Date().toISOString(), allowed: amount }),
    read: async (initiative) => {
      const usage = known.get(keyOf(initiative)) ?? load(initiative);
      known.set(keyOf(initiative), usage);
      return onDay(await usage, Date.now());
    },
  };
}
