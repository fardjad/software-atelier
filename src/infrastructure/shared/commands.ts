/**
 * Finds, pauses, and ends the commands that an instance started. Some of them outlive the shell that
 * started them, such as a server in the background, so their parent does not lead to them. Instead,
 * each instance has a mark in its environment, which every command inherits. Windows has job
 * objects for this, see `windows-commands.ts`.
 */
import { readdir, readFile } from "node:fs/promises";
import {
  windowsCommandsOfInstance,
  windowsHoldProcess,
  windowsOwnCommands,
} from "./windows-commands.ts";

export const MARK_VARIABLE = "ATELIER_INSTANCE_MARK";

/** What the controller does with everything that one instance started. */
export interface InstanceCommands {
  /** Lets it stand still, with what it still starts, until it may go on. */
  readonly freeze: (frozen: boolean) => void;
  /** Ends all of it once the instance itself ended. */
  readonly end: () => Promise<void>;
}

/** What an instance does with the commands that it started itself. */
export interface OwnCommands {
  /** Ends all commands, and no MCP server. */
  readonly end: () => Promise<void>;
  /** Also the MCP servers. */
  readonly endAll: () => Promise<void>;
  /** Takes an MCP server that just started. Call the result when it is not needed any more. */
  readonly holdServer: (pid: number) => () => void;
}

const SWEEP_MS = 250;

/** Call it right after the instance started, before it can start something itself. */
export function commandsOfInstance(
  mark: string,
  pid: number,
): InstanceCommands {
  const { freeze, end } = commandsOf(mark, pid);
  let ended = false;
  return {
    // Windows could have given the closed job to another instance, which would then stand still.
    freeze: (frozen) => {
      if (!ended) freeze(frozen);
    },
    end: async () => {
      if (ended) return;
      ended = true;
      await end();
    },
  };
}

function commandsOf(mark: string, pid: number): InstanceCommands {
  if (process.platform === "win32") {
    return windowsCommandsOfInstance(mark, pid, SWEEP_MS);
  }
  let sweep: ReturnType<typeof setInterval> | undefined;
  const signalCommands = async (signal: "SIGSTOP" | "SIGCONT") => {
    const pids = (
      await Promise.all([
        findCommands(mark, [pid]),
        findCommands(serverMark(mark), []),
      ])
    ).flat();
    // It can have changed while this was looking.
    if ((signal === "SIGSTOP") === (sweep !== undefined)) {
      signalAll(pids, signal);
    }
  };
  return {
    freeze: (frozen) => {
      clearInterval(sweep);
      sweep = frozen
        ? setInterval(() => void signalCommands("SIGSTOP"), SWEEP_MS)
        : undefined;
      void signalCommands(frozen ? "SIGSTOP" : "SIGCONT");
    },
    end: async () => {
      clearInterval(sweep);
      await Promise.all([
        endCommands(mark, []),
        endCommands(serverMark(mark), []),
      ]);
    },
  };
}

/**
 * Takes a process that just started, with everything that it starts. The result ends all of it. Only
 * Windows needs this, because Pi ends a server as a group of processes on other systems.
 */
export const holdProcess = (pid: number): (() => void) =>
  process.platform === "win32" ? windowsHoldProcess(pid) : () => {};

export function ownCommands(mark: string): OwnCommands {
  if (process.platform === "win32") return windowsOwnCommands(mark);
  const end = () => endCommands(mark, [process.pid]);
  return {
    end,
    endAll: async () => {
      await Promise.all([end(), endCommands(serverMark(mark), [])]);
    },
    // They have a mark of their own.
    holdServer: () => () => {},
  };
}

/** MCP servers last as long as the instance, so they have a mark of their own. */
export const serverMark = (mark: string): string => `mcp-${mark}`;

/** The process ids of everything with this mark, except the ones in `except`. */
async function findCommands(
  mark: string,
  except: readonly number[],
): Promise<readonly number[]> {
  const wanted = `${MARK_VARIABLE}=${mark}`;
  const found =
    process.platform === "linux"
      ? await fromProc(wanted)
      : await fromPs(wanted);
  return found.filter((pid) => !except.includes(pid));
}

async function fromProc(wanted: string): Promise<number[]> {
  const pids = (await readdir("/proc")).filter((n) => /^\d+$/.test(n));
  const marked = await Promise.all(
    pids.map(async (pid) => {
      try {
        const env = await readFile(`/proc/${pid}/environ`, "latin1");
        return env.split("\0").includes(wanted) ? [Number(pid)] : [];
      } catch {
        // It belongs to somebody else, or it is gone.
        return [];
      }
    }),
  );
  return marked.flat();
}

async function fromPs(wanted: string): Promise<number[]> {
  const ps = Bun.spawn(["ps", "-axwwE", "-o", "pid=,command="], {
    stdout: "pipe",
    stderr: "ignore",
  });
  const text = await new Response(ps.stdout).text();
  return text
    .split("\n")
    .filter((line) => line.includes(wanted))
    .map((line) => Number.parseInt(line, 10))
    .filter((pid) => pid > 0 && pid !== ps.pid);
}

function signalAll(
  pids: readonly number[],
  signal: "SIGSTOP" | "SIGCONT" | "SIGKILL",
): void {
  for (const pid of pids) {
    try {
      process.kill(pid, signal);
    } catch {
      // It ended in the meantime.
    }
  }
}

/** Ends everything with this mark, also what starts while this runs. */
async function endCommands(
  mark: string,
  except: readonly number[],
): Promise<void> {
  for (let i = 0; i < 20; i++) {
    const pids = await findCommands(mark, except);
    if (pids.length === 0) return;
    signalAll(pids, "SIGKILL");
    await Bun.sleep(10);
  }
}
