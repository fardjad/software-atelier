/**
 * The handoff to the way of saving that can finish a change after a crash. A program from before it
 * takes the write lock without looking for an unfinished change, so none may write any more when it
 * becomes active.
 */
import { join } from "node:path";
import type { Signal } from "../../../model/index.ts";
import { TIMERS, type Timers } from "../../shared/timers.ts";
import { DISK, type Disk } from "../persistence/disk.ts";
import {
  activateRecovery,
  finishUnfinishedChange,
  isRecoveryActive,
  pauseClaims,
} from "../persistence/unfinished-change.ts";
import { WorkspaceLock } from "../persistence/workspace-lock.ts";
import {
  atelierProcesses,
  couldBeAtelier,
  isSame,
  isStarterOf,
  lineOf,
  PROCESSES,
  type ProcessEntry,
  type Processes,
  type Writer,
  withDescendants,
} from "./workspace-writers.ts";

const STOP_MS = 10_000;

/**
 * Where nothing was ever saved on this machine, the repository makes recovery active with the first
 * change.
 */
const isUnused = (workspaceDir: string, disk: Disk): boolean =>
  disk.kind(join(workspaceDir, ".local", "versions.json")) === null;

/** The other Atelier processes of the workspace, or null if they cannot be listed. */
async function writersOf(
  workspaceDir: string,
  machine: Processes,
  disk: Disk,
): Promise<{
  readonly processes: readonly ProcessEntry[];
  readonly writers: readonly Writer[];
  /** Those that could be writers, but this program may not look at them. */
  readonly unread: readonly ProcessEntry[];
  /** Whether a controller started this process, directly or through others. */
  readonly fromController: boolean;
} | null> {
  const processes = await machine.list();
  if (!processes) return null;
  const own = lineOf(processes, machine.own);
  const all = await atelierProcesses(workspaceDir, processes, machine, disk);
  return {
    processes,
    writers: all.filter((w) => !own.has(w.pid)),
    unread: processes.filter((p) => couldBeAtelier(p) && !own.has(p.pid)),
    fromController: all.some(
      (w) => w.command === "controller" && own.has(w.pid),
    ),
  };
}

/** To the user, a process and the one that only started it are one. */
const listed = (writers: readonly Writer[]): string =>
  writers
    .filter((w) => !writers.some((other) => isStarterOf(w, other)))
    .map((w) => `  ${w.pid}  atelier ${w.command}`)
    .join("\n");

const unreadText = (unread: readonly ProcessEntry[]): string =>
  `Atelier cannot see whether these processes use the workspace, because they belong to somebody else or run as administrator:\n${unread
    .map((p) => `  ${p.pid}  ${p.argv[0]}`)
    .join("\n")}`;

/** Stops the writers and what they started, and waits until they are gone. */
async function stopAll(
  processes: readonly ProcessEntry[],
  writers: readonly Writer[],
  machine: Processes,
  timers: Timers,
): Promise<void> {
  const own = lineOf(processes, machine.own);
  const targets = withDescendants(processes, writers).filter(
    (p) => !own.has(p.pid),
  );
  const running = async () =>
    ((await machine.list()) ?? []).filter((p) =>
      targets.some((target) => isSame(target, p)),
    );
  for (const name of ["SIGTERM", "SIGKILL"] as const) {
    for (const entry of await running()) machine.signal(entry, name);
    const until = Date.now() + STOP_MS;
    while (Date.now() < until) {
      if ((await running()).length === 0) return;
      await timers.sleep(100);
    }
  }
  const left = await running();
  if (left.length > 0) {
    throw new Error(
      `These processes did not stop: ${left.map((p) => p.pid).join(", ")}. Nothing was changed.`,
    );
  }
}

/** Built-in agents lose their work if their controller stops while they do it. */
const workOfInstances = (signals: readonly Signal[]): readonly string[] =>
  signals.flatMap((s) =>
    s.tasks
      .filter(
        (t) =>
          t.status === "running" &&
          t.instance !== undefined &&
          Date.parse(t.claimExpiresAt ?? "") > Date.now(),
      )
      .map((t) => t.id),
  );

export interface Handoff {
  readonly workspaceDir: string;
  /** Those of all initiatives. */
  readonly listSignals: () => Promise<readonly Signal[]>;
  /** Stop the other processes. Without it, any of them refuses the handoff. */
  readonly stop?: boolean;
  /** The user says that all are stopped. For processes that this program cannot check. */
  readonly force?: boolean;
  /** How long to wait for built-in agents to finish their tasks. */
  readonly waitMs?: number;
  readonly log: (text: string) => void;
  readonly processes?: Processes;
  readonly disk?: Disk;
  readonly timers?: Timers;
}

/**
 * Makes recovery active, once no other process of the workspace can write. Returns what to tell the
 * user.
 */
export async function handOff({
  workspaceDir,
  listSignals,
  stop = false,
  force = false,
  waitMs = 60 * 60_000,
  log,
  processes = PROCESSES,
  disk = DISK,
  timers = TIMERS,
}: Handoff): Promise<string> {
  if (await isRecoveryActive(workspaceDir, disk)) {
    return "Recovery is active already. Nothing was changed.";
  }
  if (isUnused(workspaceDir, disk)) {
    return "Nothing is saved on this machine yet, so recovery is active with the first change.";
  }
  if (processes.ofAgent) {
    throw new Error(
      "A built-in agent started this command, so it could stop with the agent. Run it in a terminal of your own. Nothing was changed.",
    );
  }
  const first = await writersOf(workspaceDir, processes, disk);
  if (!first && !force) {
    throw new Error(
      "Atelier cannot list the processes on this system. Stop the Atelier server, the controllers, the listeners, and every other atelier command of this workspace, and then run this again with --force. Nothing was changed.",
    );
  }
  if (first?.fromController) {
    throw new Error(
      "A controller started this command, so it would stop with it. Run it in a terminal of your own. Nothing was changed.",
    );
  }
  if (first && first.writers.length > 0 && !stop) {
    throw new Error(
      `These processes use the workspace:\n${listed(first.writers)}\nStop them and run this again, or run it with --stop. Nothing was changed.`,
    );
  }
  const refuseUnread = (unread: readonly ProcessEntry[] = []) => {
    if (unread.length === 0 || force) return;
    throw new Error(
      `${unreadText(unread)}\nStop them if they do, and run this again with --force. Nothing was changed.`,
    );
  };
  refuseUnread(first?.unread);

  const resume = await pauseClaims(workspaceDir, disk);
  try {
    if (stop) {
      const until = Date.now() + waitMs;
      for (let told = ""; ; await timers.sleep(500)) {
        const busy = workOfInstances(await listSignals()).join(", ");
        if (!busy) break;
        if (Date.now() >= until) {
          throw new Error(
            `Built-in agents still work on: ${busy}. Nothing was changed.`,
          );
        }
        if (busy !== told) {
          log(`Waiting for the built-in agents to finish: ${busy}`);
        }
        told = busy;
      }
    }
    const lock = new WorkspaceLock(join(workspaceDir, ".local", "write.lock"), {
      tryLock: disk.tryLock,
      whenAcquired: () => finishUnfinishedChange(workspaceDir, disk),
    });
    // Waits for the one that writes now, and keeps all others waiting.
    await lock.run(async () => {
      const found = await writersOf(workspaceDir, processes, disk);
      refuseUnread(found?.unread);
      if (found && found.writers.length > 0) {
        if (!stop) {
          throw new Error(
            `These processes started meanwhile:\n${listed(found.writers)}\nNothing was changed.`,
          );
        }
        log(`Stopping:\n${listed(found.writers)}`);
        await stopAll(found.processes, found.writers, processes, timers);
        const left = await writersOf(workspaceDir, processes, disk);
        if (left && left.writers.length > 0) {
          throw new Error(
            `These processes use the workspace again:\n${listed(left.writers)}\nNothing was changed. Something starts them again, so stop that first.`,
          );
        }
      }
      await activateRecovery(workspaceDir, disk);
    });
  } finally {
    await resume();
  }
  return "Recovery is active. Start the Atelier server, the controllers, and the listeners again.";
}

/**
 * For the server when it starts: makes recovery active if no other process can be writing.
 * Otherwise returns what to tell the user.
 */
export async function activateIfAlone(
  workspaceDir: string,
  {
    processes = PROCESSES,
    disk = DISK,
  }: {
    readonly processes?: Processes;
    readonly disk?: Disk | undefined;
  } = {},
): Promise<string | null> {
  if (
    (await isRecoveryActive(workspaceDir, disk)) ||
    isUnused(workspaceDir, disk)
  ) {
    return null;
  }
  const hint =
    "Changes are not finished after a crash yet. Run `atelier recovery activate --stop` in a terminal to change that.";
  const lock = new WorkspaceLock(join(workspaceDir, ".local", "write.lock"), {
    tryLock: disk.tryLock,
  });
  return lock.run(async () => {
    const found = await writersOf(workspaceDir, processes, disk);
    if (!found || found.writers.length > 0) return hint;
    if (found.unread.length > 0) return `${unreadText(found.unread)}\n${hint}`;
    await activateRecovery(workspaceDir, disk);
    return null;
  });
}
