/**
 * Finds the Atelier processes that use a workspace. A version from before recovery cannot say that
 * it is there, so this looks at all processes of the machine.
 */
import { readdir, readFile, readlink } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { DISK, type Disk } from "../persistence/disk.ts";

export interface ProcessEntry {
  readonly pid: number;
  readonly parent: number;
  readonly argv: readonly string[];
}

export interface Writer extends ProcessEntry {
  /** Such as `serve`, `controller`, or `listen`. */
  readonly command: string;
}

/** The processes of this machine. It is behind an interface, so that tests can say what runs. */
export interface Processes {
  /** The id of this one. */
  readonly own: number;
  /** Null where this program cannot list the processes and their folders. */
  list(): Promise<readonly ProcessEntry[] | null>;
  /** The folder that a process runs in, or null if nobody can tell. */
  folderOf(pid: number): Promise<string | null>;
  /** What `ATELIER_WORKSPACE` says to a process. */
  workspaceVariableOf(pid: number): Promise<string | undefined>;
  /** One that is gone already is fine. */
  signal(pid: number, name: NodeJS.Signals): void;
}

async function listProcesses(): Promise<readonly ProcessEntry[] | null> {
  if (process.platform === "linux") {
    const pids = (await readdir("/proc")).filter((n) => /^\d+$/.test(n));
    const found = await Promise.all(
      pids.map(async (name): Promise<ProcessEntry | null> => {
        try {
          const [cmdline, status] = await Promise.all([
            readFile(`/proc/${name}/cmdline`, "utf8"),
            readFile(`/proc/${name}/stat`, "utf8"),
          ]);
          // The name in parentheses can have spaces, so count from after it.
          const [, parent = "0"] = status
            .slice(status.lastIndexOf(")") + 2)
            .split(" ");
          const argv = cmdline.split("\0").filter(Boolean);
          // One that has ended, but is still listed, has no arguments.
          if (argv.length === 0) return null;
          return { pid: Number(name), parent: Number(parent), argv };
        } catch {
          return null;
        }
      }),
    );
    return found.filter((p) => p !== null);
  }
  if (process.platform === "darwin") {
    const output = await run(["ps", "-axo", "pid=,ppid=,command="]);
    return output.split("\n").flatMap((line) => {
      const [, pid, parent, command] =
        /^\s*(\d+)\s+(\d+)\s+(.+)$/.exec(line) ?? [];
      return command
        ? [
            {
              pid: Number(pid),
              parent: Number(parent),
              argv: command.split(" "),
            },
          ]
        : [];
    });
  }
  return null;
}

async function run(command: readonly string[]): Promise<string> {
  const child = Bun.spawn([...command], { stdout: "pipe", stderr: "ignore" });
  return new Response(child.stdout).text();
}

async function folderOf(pid: number): Promise<string | null> {
  if (process.platform === "linux") {
    return readlink(`/proc/${pid}/cwd`).catch(() => null);
  }
  const output = await run([
    "lsof",
    "-a",
    "-d",
    "cwd",
    "-Fn",
    "-p",
    String(pid),
  ]);
  return /^n(.+)$/m.exec(output)?.[1] ?? null;
}

/** What `ATELIER_WORKSPACE` says to that process. Nothing else of its environment is kept. */
async function workspaceVariableOf(pid: number): Promise<string | undefined> {
  if (process.platform !== "linux") return undefined;
  const environment = await readFile(`/proc/${pid}/environ`, "utf8").catch(
    () => "",
  );
  const prefix = "ATELIER_WORKSPACE=";
  return environment
    .split("\0")
    .find((entry) => entry.startsWith(prefix))
    ?.slice(prefix.length);
}

export const PROCESSES: Processes = {
  own: process.pid,
  list: listProcesses,
  folderOf,
  workspaceVariableOf,
  signal: (pid, name) => {
    try {
      process.kill(pid, name);
    } catch {
      // It is gone already.
    }
  },
};

async function isSourceOfAtelier(script: string, disk: Disk): Promise<boolean> {
  const path = await disk.realPath(script).catch(() => null);
  if (!path || !["bin.ts", "cli.ts"].includes(basename(path))) return false;
  try {
    const text = await disk.read(join(dirname(dirname(path)), "package.json"));
    return (JSON.parse(text) as { name?: string }).name === "software-atelier";
  } catch {
    return false;
  }
}

/** What comes after the program, or null if this process does not run Atelier. */
async function atelierArgs(
  argv: readonly string[],
  folder: () => Promise<string | null>,
  disk: Disk,
): Promise<readonly string[] | null> {
  const program = basename(argv[0] ?? "");
  // The standalone program.
  if (/^atelier(-(linux|darwin|windows)-\w+)?(\.exe)?$/.test(program)) {
    return argv.slice(1);
  }
  if (!/^bun(\.exe)?$/.test(program)) return null;
  let at = argv.findIndex((arg, i) => i > 0 && !arg.startsWith("-"));
  if (argv[at] === "run") {
    at = argv.findIndex((arg, i) => i > at && !arg.startsWith("-"));
  }
  const script = argv[at];
  if (!script) return null;
  const from = await folder();
  if (from === null) return null;
  return (await isSourceOfAtelier(resolve(from, script), disk))
    ? argv.slice(at + 1)
    : null;
}

function workspaceFlag(args: readonly string[]): string | undefined {
  for (const [i, arg] of args.entries()) {
    if (arg === "--workspace" || arg === "-w") return args[i + 1];
    if (arg.startsWith("--workspace=")) {
      return arg.slice("--workspace=".length);
    }
  }
  return undefined;
}

/** This process and those that started it. */
export function lineOf(
  processes: readonly ProcessEntry[],
  pid: number,
): ReadonlySet<number> {
  const byPid = new Map(processes.map((p) => [p.pid, p]));
  const line = new Set<number>();
  for (let at = pid; at > 1 && !line.has(at); at = byPid.get(at)?.parent ?? 0) {
    line.add(at);
  }
  return line;
}

/** The processes and everything that they started. */
export function withDescendants(
  processes: readonly ProcessEntry[],
  pids: Iterable<number>,
): ReadonlySet<number> {
  const found = new Set(pids);
  for (let size = -1; size !== found.size; ) {
    size = found.size;
    for (const p of processes) if (found.has(p.parent)) found.add(p.pid);
  }
  return found;
}

/** Every Atelier process of this workspace, also the one that asks. */
export async function atelierProcesses(
  workspaceDir: string,
  processes: readonly ProcessEntry[],
  machine: Pick<Processes, "folderOf" | "workspaceVariableOf">,
  disk: Disk = DISK,
): Promise<readonly Writer[]> {
  const real = (path: string) => disk.realPath(path).catch(() => resolve(path));
  const wanted = await real(workspaceDir);
  const found = await Promise.all(
    processes.map(async (entry): Promise<Writer | null> => {
      let folder: Promise<string | null> | undefined;
      const folderOnce = () => {
        folder ??= machine.folderOf(entry.pid);
        return folder;
      };
      const args = await atelierArgs(entry.argv, folderOnce, disk);
      const command = args?.[0];
      if (!args || !command || command.startsWith("-")) return null;
      const from = await folderOnce();
      if (from === null) return null;
      const named =
        workspaceFlag(args) ??
        (await machine.workspaceVariableOf(entry.pid)) ??
        ".atelier";
      return (await real(resolve(from, named))) === wanted
        ? { ...entry, command }
        : null;
    }),
  );
  return found.filter((w) => w !== null);
}
