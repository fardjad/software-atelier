/**
 * Finds the commands that an instance started. Some of them outlive the shell that started them,
 * such as a server in the background, so their parent does not lead to them. Instead, each
 * instance has a mark in its environment, which every command inherits.
 *
 * Windows does not show the environment of other processes. There, only Pi itself ends the
 * commands that it still knows.
 */
import { readdir, readFile } from "node:fs/promises";

export const MARK_VARIABLE = "ATELIER_INSTANCE_MARK";

/** MCP servers last as long as the instance, so they have a mark of their own. */
export const serverMark = (mark: string): string => `mcp-${mark}`;

/** The process ids of everything with this mark, except the ones in `except`. */
export async function findCommands(
  mark: string,
  except: readonly number[],
): Promise<readonly number[]> {
  const wanted = `${MARK_VARIABLE}=${mark}`;
  const found =
    process.platform === "linux"
      ? await fromProc(wanted)
      : process.platform === "win32"
        ? []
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

export function signalAll(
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
export async function endCommands(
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
