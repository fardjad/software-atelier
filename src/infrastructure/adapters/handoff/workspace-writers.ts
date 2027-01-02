/**
 * Finds the Atelier processes that use a workspace. A version from before recovery cannot say that
 * it is there, so this looks at all processes of the machine.
 */
import { readdir, readFile, readlink } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { MARK_VARIABLE } from "../../shared/commands.ts";
import {
  endProcess,
  type ProcessDetails,
  readProcess,
  listProcesses as windowsProcesses,
} from "../../shared/windows.ts";
import { DISK, type Disk } from "../persistence/disk.ts";

export interface ProcessEntry {
  readonly pid: number;
  readonly parent: number;
  /** When it was created. Only Windows says it, because there its id can go to another process. */
  readonly started?: bigint;
  readonly argv: readonly string[];
  /** Set if this program may not see more of it than its name, which then is all of `argv`. */
  readonly unread?: true;
}

export interface Writer extends ProcessEntry {
  /** Such as `serve`, `controller`, or `listen`. */
  readonly command: string;
}

/** The processes of this machine. It is behind an interface, so that tests can say what runs. */
export interface Processes {
  /** The id of this one. */
  readonly own: number;
  /**
   * Whether a built-in agent started this one, as its environment says. Only set on Windows, where
   * a script of Git Bash can hide the parents.
   */
  readonly ofAgent?: boolean;
  /** Null where this program cannot list the processes and their folders. */
  list(): Promise<readonly ProcessEntry[] | null>;
  /** The folder that a process runs in, or null if nobody can tell. */
  folderOf(pid: number): Promise<string | null>;
  /** What `ATELIER_WORKSPACE` says to a process. */
  workspaceVariableOf(pid: number): Promise<string | undefined>;
  /** One that is gone already is fine. */
  signal(entry: ProcessEntry, name: NodeJS.Signals): void;
}

const isWindows = process.platform === "win32";

/** How often to look again at a program that just starts, and cannot be read yet. */
const LOOKS = 3;
const LOOK_AGAIN_MS = 50;

/** Windows says little about a process that belongs to somebody else. */
async function listOnWindows(): Promise<readonly ProcessEntry[]> {
  for (let look = 1; ; look++) {
    const found = windowsProcesses().flatMap(
      ({ pid, parent, program }): readonly ProcessEntry[] => {
        const details = readProcess(pid);
        if (details === undefined) return [];
        return details
          ? [
              {
                pid,
                parent,
                started: details.started,
                argv: [program, ...details.argv.slice(1)],
              },
            ]
          : [{ pid, parent, argv: [program], unread: true }];
      },
    );
    if (look === LOOKS || !found.some(couldBeAtelier)) return found;
    await Bun.sleep(LOOK_AGAIN_MS);
  }
}

const detailsOf = (pid: number): ProcessDetails | undefined =>
  readProcess(pid) ?? undefined;

async function listProcesses(): Promise<readonly ProcessEntry[] | null> {
  if (isWindows) return listOnWindows();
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
    const [programs, commands] = await Promise.all([
      run(["ps", "-axwwo", "pid=,comm="]),
      run(["ps", "-axwwo", "pid=,ppid=,command="]),
    ]);
    const programOf = new Map(
      programs.split("\n").map((line) => {
        const [, pid, program = ""] = /^\s*(\d+)\s+(.+)$/.exec(line) ?? [];
        return [pid, program];
      }),
    );
    return commands.split("\n").flatMap((line) => {
      const [, pid, parent, command] =
        /^\s*(\d+)\s+(\d+)\s+(.+)$/.exec(line) ?? [];
      return command
        ? [
            {
              pid: Number(pid),
              parent: Number(parent),
              argv: argvOf(command, programOf.get(pid) ?? ""),
            },
          ]
        : [];
    });
  }
  return null;
}

/**
 * The arguments in a line of `ps`, which puts only a space between them. A space can also be in the
 * path of the program, of its script, and of the workspace, so this finds where each of them ends.
 * A workspace with a space in its path is only found if its folder is called `.atelier`.
 */
export function argvOf(command: string, program: string): readonly string[] {
  const isWhole = command === program || command.startsWith(`${program} `);
  const first = program && isWhole ? program : (command.split(" ")[0] ?? "");
  const argv = [first];
  const words = command.slice(first.length).split(" ").filter(Boolean);
  for (let i = 0; i < words.length; ) {
    const word = words[i] ?? "";
    const rest = words.slice(i + 1);
    const endsAt = (end: RegExp) =>
      end.test(word) ? 0 : rest.findIndex((w) => end.test(w)) + 1;
    let more = 0;
    if (
      /^(--workspace|-w)$/.test(argv.at(-1) ?? "") ||
      word.startsWith("--workspace=")
    ) {
      more = endsAt(/(^|\/)\.atelier\/?$/);
      // What comes after a flag is not part of the path.
      if (rest.slice(0, more).some((w) => w.startsWith("-"))) more = 0;
    } else if (word.startsWith("/")) {
      more = endsAt(/\.[jt]s$/);
    }
    argv.push([word, ...rest.slice(0, more)].join(" "));
    i += 1 + more;
  }
  return argv;
}

async function run(command: readonly string[]): Promise<string> {
  const child = Bun.spawn([...command], { stdout: "pipe", stderr: "ignore" });
  return new Response(child.stdout).text();
}

async function folderOf(pid: number): Promise<string | null> {
  if (isWindows) return detailsOf(pid)?.folder || null;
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
  if (isWindows) return detailsOf(pid)?.variable("ATELIER_WORKSPACE");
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
  ofAgent: isWindows && Boolean(process.env[MARK_VARIABLE]),
  list: listProcesses,
  folderOf,
  workspaceVariableOf,
  signal: ({ pid, started }, name) => {
    if (isWindows) {
      if (started !== undefined) endProcess(pid, started);
      return;
    }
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

/** The standalone program, whose name can say for which system it is. */
const PROGRAM = /^atelier(-(linux|darwin|windows)-\w+)?(\.exe)?$/i;
const BUN = /^bun(\.exe)?$/i;

/** Whether nobody can tell if this process uses the workspace. */
export const couldBeAtelier = ({
  unread,
  argv: [program = ""],
}: ProcessEntry) =>
  Boolean(unread) && (PROGRAM.test(program) || BUN.test(program));

/**
 * Whether one only started the other. Bun installs the command on Windows as a small `atelier.exe`,
 * which starts Bun with the same arguments and waits for it.
 */
export const isStarterOf = (starter: Writer, writer: Writer): boolean =>
  starter.pid === writer.parent &&
  starter.command === writer.command &&
  PROGRAM.test(basename(starter.argv[0] ?? "")) &&
  BUN.test(basename(writer.argv[0] ?? "")) &&
  canHaveStarted(starter, writer);

/** What comes after the program, or null if this process does not run Atelier. */
async function atelierArgs(
  argv: readonly string[],
  folder: () => Promise<string | null>,
  disk: Disk,
): Promise<readonly string[] | null> {
  const program = basename(argv[0] ?? "");
  if (PROGRAM.test(program)) return argv.slice(1);
  if (!BUN.test(program)) return null;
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

/** Whether it is the same process, and not another one that got its id. */
export const isSame = (a: ProcessEntry, b: ProcessEntry): boolean =>
  a.pid === b.pid && a.started === b.started;

/** False for a process that got the id of the parent after that ended. */
const canHaveStarted = (parent: ProcessEntry, child: ProcessEntry): boolean =>
  parent.started === undefined ||
  child.started === undefined ||
  parent.started <= child.started;

/** This process and those that started it. */
export function lineOf(
  processes: readonly ProcessEntry[],
  pid: number,
): ReadonlySet<number> {
  const byPid = new Map(processes.map((p) => [p.pid, p]));
  const line = new Set<number>();
  for (let at = pid; at > 1 && !line.has(at); ) {
    line.add(at);
    const entry = byPid.get(at);
    const parent = byPid.get(entry?.parent ?? 0);
    if (!entry || (parent && !canHaveStarted(parent, entry))) break;
    at = entry.parent;
  }
  return line;
}

/** The processes and everything that they started, as far as this program may see it. */
export function withDescendants(
  processes: readonly ProcessEntry[],
  from: readonly ProcessEntry[],
): readonly ProcessEntry[] {
  const found = new Map(from.map((p) => [p.pid, p]));
  for (let size = -1; size !== found.size; ) {
    size = found.size;
    for (const p of processes) {
      const parent = found.get(p.parent);
      if (found.has(p.pid) || p.unread || !parent) continue;
      if (canHaveStarted(parent, p)) found.set(p.pid, p);
    }
  }
  return [...found.values()];
}

/** Every Atelier process of this workspace, also the one that asks. */
export async function atelierProcesses(
  workspaceDir: string,
  processes: readonly ProcessEntry[],
  machine: Pick<Processes, "folderOf" | "workspaceVariableOf">,
  disk: Disk = DISK,
): Promise<readonly Writer[]> {
  const real = (path: string) => disk.realPath(path).catch(() => resolve(path));
  // Windows finds a folder by its name in any case.
  const sameName = (path: string) => (isWindows ? path.toLowerCase() : path);
  const wanted = sameName(await real(workspaceDir));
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
      return sameName(await real(resolve(from, named))) === wanted
        ? { ...entry, command }
        : null;
    }),
  );
  return found.filter((w) => w !== null);
}
