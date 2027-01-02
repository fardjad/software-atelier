/**
 * What Atelier asks Windows itself for, because Bun has no way to do it. Nothing is loaded before
 * the first call, and nobody may call this on another system. Windows on x64 and on ARM64 have the
 * same layout for everything here.
 */
import {
  dlopen,
  type Pointer,
  read,
  FFIType as T,
  toArrayBuffer,
} from "bun:ffi";
import { toNamespacedPath } from "node:path";

const once = <V>(make: () => V): (() => V) => {
  let made: { readonly value: V } | undefined;
  return () => {
    made ??= { value: make() };
    return made.value;
  };
};

const kernel = once(
  () =>
    dlopen("kernel32.dll", {
      CloseHandle: { args: [T.u64], returns: T.i32 },
      CreateFileW: {
        args: [T.ptr, T.u32, T.u32, T.ptr, T.u32, T.u32, T.u64],
        returns: T.u64,
      },
      SetFileInformationByHandle: {
        args: [T.u64, T.i32, T.ptr, T.u32],
        returns: T.i32,
      },
      OpenProcess: { args: [T.u32, T.i32, T.u32], returns: T.u64 },
      TerminateProcess: { args: [T.u64, T.u32], returns: T.i32 },
      QueryFullProcessImageNameW: {
        args: [T.u64, T.u32, T.ptr, T.ptr],
        returns: T.i32,
      },
      GetExitCodeProcess: { args: [T.u64, T.ptr], returns: T.i32 },
      GetProcessTimes: {
        args: [T.u64, T.ptr, T.ptr, T.ptr, T.ptr],
        returns: T.i32,
      },
      ReadProcessMemory: {
        args: [T.u64, T.u64, T.ptr, T.u64, T.ptr],
        returns: T.i32,
      },
      CreateToolhelp32Snapshot: { args: [T.u32, T.u32], returns: T.u64 },
      Process32FirstW: { args: [T.u64, T.ptr], returns: T.i32 },
      Process32NextW: { args: [T.u64, T.ptr], returns: T.i32 },
      LocalFree: { args: [T.ptr], returns: T.ptr },
      lstrlenW: { args: [T.ptr], returns: T.i32 },
      CreateJobObjectW: { args: [T.ptr, T.ptr], returns: T.u64 },
      OpenJobObjectW: { args: [T.u32, T.i32, T.ptr], returns: T.u64 },
      SetInformationJobObject: {
        args: [T.u64, T.i32, T.ptr, T.u32],
        returns: T.i32,
      },
      QueryInformationJobObject: {
        args: [T.u64, T.i32, T.ptr, T.u32, T.ptr],
        returns: T.i32,
      },
      AssignProcessToJobObject: { args: [T.u64, T.u64], returns: T.i32 },
      IsProcessInJob: { args: [T.u64, T.u64, T.ptr], returns: T.i32 },
      TerminateJobObject: { args: [T.u64, T.u32], returns: T.i32 },
    }).symbols,
);

const native = once(
  () =>
    dlopen("ntdll.dll", {
      NtSuspendProcess: { args: [T.u64], returns: T.i32 },
      NtResumeProcess: { args: [T.u64], returns: T.i32 },
      NtQueryInformationProcess: {
        args: [T.u64, T.u32, T.ptr, T.u32, T.ptr],
        returns: T.i32,
      },
    }).symbols,
);

const settings = once(
  () =>
    dlopen("advapi32.dll", {
      RegGetValueW: {
        args: [T.u64, T.ptr, T.ptr, T.u32, T.ptr, T.ptr, T.ptr],
        returns: T.i32,
      },
    }).symbols,
);

const shell = once(
  () =>
    dlopen("shell32.dll", {
      CommandLineToArgvW: { args: [T.ptr, T.ptr], returns: T.ptr },
    }).symbols,
);

const NO_FILE = 0xffff_ffff_ffff_ffffn;

/** What the system calls `DELETE`, and is also needed for another name. */
const MAY_RENAME = 0x0001_0000;
const SHARED_WITH_ALL = 7;
const ONLY_EXISTING = 3;
/** Also a folder, and a link itself instead of where it leads. */
const FOLDERS_AND_LINKS = 0x0220_0000;
/** The number of `FileRenameInfoEx`. */
const RENAME = 22;
/** Replaces what is there, also while somebody has it open, as on other systems. */
const REPLACE_AS_POSIX = 3;

const wide = (text: string): Buffer => Buffer.from(`${text}\0`, "utf16le");

/**
 * Gives a file or a folder another name, and replaces a file that has it, also if other programs
 * read that one right now. They go on reading the old content. False if it did not work, such as on
 * a file system that does not know this.
 */
export function renameOverOpenFile(from: string, to: string): boolean {
  const { CloseHandle, CreateFileW, SetFileInformationByHandle } = kernel();
  const file = CreateFileW(
    // Otherwise, Windows refuses a path of more than 260 characters.
    wide(toNamespacedPath(from)),
    MAY_RENAME,
    SHARED_WITH_ALL,
    null,
    ONLY_EXISTING,
    FOLDERS_AND_LINKS,
    0n,
  );
  if (file === NO_FILE) return false;
  try {
    // FILE_RENAME_INFO: the flags, a folder that is not used, the length of the name, and the name.
    const name = wide(toNamespacedPath(to));
    const info = Buffer.alloc(20 + name.length);
    info.writeUInt32LE(REPLACE_AS_POSIX, 0);
    info.writeUInt32LE(name.length - 2, 16);
    name.copy(info, 20);
    return SetFileInformationByHandle(file, RENAME, info, info.length) !== 0;
  } finally {
    CloseHandle(file);
  }
}

// --- Processes that belong together ---

const MAY_END = 0x0001;
const MAY_ASSIGN = 0x0100;
const MAY_ASK = 0x1000;
const MAY_SUSPEND = 0x0800;
/** The number of `JobObjectBasicProcessIdList`. */
const MEMBERS = 3;
/** The number of `JobObjectExtendedLimitInformation`, its size, and where its flags are. */
const LIMITS = 9;
const LIMITS_SIZE = 144;
const LIMIT_FLAGS = 16;
const ENDS_WHEN_CLOSED = 0x2000;
const JOB_ALL_ACCESS = 0x1f_001f;
const MOST_MEMBERS = 4096;

/** A process that is open. Windows gives its id to no other one until it is closed. */
type Handle = bigint;

/**
 * A job object: a process, and everything that it starts from then on, whoever its parent is. Its
 * processes end when the last program closes it, also if that program is killed.
 */
export class Job {
  readonly #handle: Handle;

  private constructor(handle: Handle) {
    this.#handle = handle;
  }

  /** With a name, other programs of this account can open it. */
  static create(name?: string): Job {
    const { CreateJobObjectW, SetInformationJobObject } = kernel();
    const handle = CreateJobObjectW(null, name ? wide(name) : null);
    const limits = Buffer.alloc(LIMITS_SIZE);
    limits.writeUInt32LE(ENDS_WHEN_CLOSED, LIMIT_FLAGS);
    if (
      !handle ||
      !SetInformationJobObject(handle, LIMITS, limits, LIMITS_SIZE)
    ) {
      throw new Error("Windows does not create a job object");
    }
    return new Job(handle);
  }

  static open(name: string): Job | null {
    const handle = kernel().OpenJobObjectW(JOB_ALL_ACCESS, 0, wide(name));
    return handle ? new Job(handle) : null;
  }

  /** False if the process is gone, or if Windows does not allow it. */
  add(pid: number): boolean {
    const process = kernel().OpenProcess(MAY_END | MAY_ASSIGN, 0, pid);
    if (!process) return false;
    try {
      return kernel().AssignProcessToJobObject(this.#handle, process) !== 0;
    } finally {
      kernel().CloseHandle(process);
    }
  }

  isEmpty(): boolean {
    return this.#members().length === 0;
  }

  /** Ends all of it. The processes can need a moment for that. */
  end(): void {
    kernel().TerminateJobObject(this.#handle, 1);
  }

  /** Ends its processes, and returns how many there were. */
  endMembers(except: Except): number {
    return this.#withMembers(MAY_END, except, (_pid, process) => {
      kernel().TerminateProcess(process, 1);
      return true;
    });
  }

  /**
   * Suspends its processes that `suspended` does not have yet, and adds them there. Suspending adds
   * up, so each one gets it once.
   */
  suspendMembers(except: Except, suspended: Map<number, Handle>): void {
    this.#withMembers(MAY_SUSPEND, except, (pid, process) => {
      if (suspended.has(pid) || native().NtSuspendProcess(process) < 0) {
        return true;
      }
      suspended.set(pid, process);
      return false;
    });
  }

  close(): void {
    kernel().CloseHandle(this.#handle);
  }

  #members(): readonly number[] {
    const list = Buffer.alloc(8 + 8 * MOST_MEMBERS);
    // If there are more, it still gives as many as fit.
    kernel().QueryInformationJobObject(
      this.#handle,
      MEMBERS,
      list,
      list.length,
      null,
    );
    return Array.from({ length: list.readUInt32LE(4) }, (_, i) =>
      Number(list.readBigUInt64LE(8 + 8 * i)),
    );
  }

  #has(process: Handle): boolean {
    const answer = Buffer.alloc(4);
    kernel().IsProcessInJob(process, this.#handle, answer);
    return answer.readInt32LE(0) !== 0;
  }

  /** `act` says whether the process can be closed. Returns how many there were. */
  #withMembers(
    access: number,
    { pid: own, jobs = [] }: Except,
    act: (pid: number, process: Handle) => boolean,
  ): number {
    let count = 0;
    for (const pid of this.#members()) {
      if (pid === own) continue;
      const process = kernel().OpenProcess(access | MAY_ASK, 0, pid);
      if (!process) continue;
      let isDone = true;
      // Another process can have got the id since the list was made.
      if (
        this.#has(process) &&
        !jobs.some((job) => job.#has(process)) &&
        !isConsole(process)
      ) {
        count++;
        isDone = act(pid, process);
      }
      if (isDone) kernel().CloseHandle(process);
    }
    return count;
  }
}

/** What stays. */
export interface Except {
  readonly pid?: number;
  readonly jobs?: readonly Job[];
}

/** Lets processes go on that `suspendMembers` suspended. */
export function resume(suspended: Map<number, Handle>): void {
  for (const process of suspended.values()) {
    native().NtResumeProcess(process);
    kernel().CloseHandle(process);
  }
  suspended.clear();
}

/** Windows itself starts one for each console. It ends when no program uses its console. */
function isConsole(process: Handle): boolean {
  const path = Buffer.alloc(2 * 1024);
  const length = Buffer.alloc(4);
  length.writeUInt32LE(path.length / 2);
  kernel().QueryFullProcessImageNameW(process, 0, path, length);
  return /\\conhost\.exe$/i.test(
    path.toString("utf16le", 0, 2 * length.readUInt32LE(0)),
  );
}

// --- All processes of the machine ---

const MAY_READ_ALL = 0x0410;
const ALL_PROCESSES = 0x2;
const STILL_RUNS = 259;
/** `PROCESSENTRY32W`, and where it has the id, the parent, and the name of the program. */
const ENTRY_SIZE = 568;
const ENTRY_PID = 8;
const ENTRY_PARENT = 32;
const ENTRY_NAME = 44;
/** Where a process has its parameters, and what they have. All 64-bit versions have the same. */
const PARAMETERS = 0x20n;
const PARAMETERS_SIZE = 0x3f8;
const FOLDER = 0x38;
const COMMAND_LINE = 0x70;
const ENVIRONMENT = 0x80;
const ENVIRONMENT_SIZE = 0x3f0;

export interface ListedProcess {
  readonly pid: number;
  /** Windows keeps it when the parent ends, and can give the same id to a new process. */
  readonly parent: number;
  /** Such as `bun.exe`. */
  readonly program: string;
}

export function listProcesses(): readonly ListedProcess[] {
  const { CreateToolhelp32Snapshot, Process32FirstW, Process32NextW } =
    kernel();
  const list = CreateToolhelp32Snapshot(ALL_PROCESSES, 0);
  if (list === NO_FILE) throw new Error("Windows does not list its processes");
  try {
    const found: ListedProcess[] = [];
    const entry = Buffer.alloc(ENTRY_SIZE);
    entry.writeUInt32LE(ENTRY_SIZE);
    let more = Process32FirstW(list, entry);
    while (more) {
      const name = entry.toString("utf16le", ENTRY_NAME);
      found.push({
        pid: entry.readUInt32LE(ENTRY_PID),
        parent: entry.readUInt32LE(ENTRY_PARENT),
        program: name.slice(0, name.indexOf("\0")),
      });
      more = Process32NextW(list, entry);
    }
    return found;
  } finally {
    kernel().CloseHandle(list);
  }
}

export interface ProcessDetails {
  /** When it was created. Together with the id, this names one process. */
  readonly started: bigint;
  readonly argv: readonly string[];
  readonly folder: string;
  readonly variable: (name: string) => string | undefined;
}

/**
 * Null if it may not be read, which also is so for one that an administrator started. Undefined if
 * it ended.
 */
export function readProcess(pid: number): ProcessDetails | null | undefined {
  const process = kernel().OpenProcess(MAY_READ_ALL, 0, pid);
  if (!process) return null;
  try {
    if (!isRunning(process)) return undefined;
    const basic = Buffer.alloc(48);
    native().NtQueryInformationProcess(process, 0, basic, basic.length, null);
    const at = memoryOf(process, basic.readBigUInt64LE(8) + PARAMETERS, 8);
    const parameters =
      at && memoryOf(process, at.readBigUInt64LE(), PARAMETERS_SIZE);
    if (!parameters) return isRunning(process) ? null : undefined;
    const text = (offset: number) =>
      memoryOf(
        process,
        parameters.readBigUInt64LE(offset + 8),
        parameters.readUInt16LE(offset),
      )?.toString("utf16le") ?? "";
    const variables =
      memoryOf(
        process,
        parameters.readBigUInt64LE(ENVIRONMENT),
        Number(parameters.readBigUInt64LE(ENVIRONMENT_SIZE)),
      )
        ?.toString("utf16le")
        .split("\0") ?? [];
    return {
      started: startOf(process),
      argv: splitCommandLine(text(COMMAND_LINE)),
      folder: text(FOLDER),
      variable: (name) => {
        const prefix = `${name}=`.toLowerCase();
        return variables
          .find((entry) => entry.toLowerCase().startsWith(prefix))
          ?.slice(prefix.length);
      },
    };
  } finally {
    kernel().CloseHandle(process);
  }
}

/** Ends a process, unless another one has its id by now. */
export function endProcess(pid: number, started: bigint): void {
  const process = kernel().OpenProcess(MAY_END | MAY_ASK, 0, pid);
  if (!process) return;
  if (startOf(process) === started) kernel().TerminateProcess(process, 1);
  kernel().CloseHandle(process);
}

/** One that ended stays in the list as long as another program has it open. */
function isRunning(process: Handle): boolean {
  const code = Buffer.alloc(4);
  kernel().GetExitCodeProcess(process, code);
  return code.readUInt32LE() === STILL_RUNS;
}

function startOf(process: Handle): bigint {
  const [created, ...others] = [0, 1, 2, 3].map(() => Buffer.alloc(8));
  const [exited, inKernel, inProgram] = others;
  kernel().GetProcessTimes(
    process,
    created as Buffer,
    exited as Buffer,
    inKernel as Buffer,
    inProgram as Buffer,
  );
  return (created as Buffer).readBigUInt64LE();
}

function memoryOf(process: Handle, at: bigint, size: number): Buffer | null {
  if (!at || !size) return null;
  const memory = Buffer.alloc(size);
  return kernel().ReadProcessMemory(process, at, memory, BigInt(size), null)
    ? memory
    : null;
}

function splitCommandLine(line: string): readonly string[] {
  // For an empty text, Windows answers with the path of this program.
  if (!line.trim()) return [];
  const count = Buffer.alloc(4);
  const list = shell().CommandLineToArgvW(wide(line), count);
  if (!list) return [];
  try {
    return Array.from({ length: count.readInt32LE() }, (_, i) => {
      const word = read.ptr(list, 8 * i) as Pointer;
      const length = 2 * kernel().lstrlenW(word);
      return length === 0
        ? ""
        : Buffer.from(toArrayBuffer(word, 0, length)).toString("utf16le");
    });
  } finally {
    kernel().LocalFree(list);
  }
}

// --- Settings of Windows ---

const LOCAL_MACHINE = 0xffff_ffff_8000_0002n;
const CURRENT_USER = 0xffff_ffff_8000_0001n;
/** Only a text. Windows puts the values of variables such as `%SystemRoot%` into it. */
const AS_TEXT = 0x2;
const LONGEST_PATH = 64 * 1024;

/** The `Path` of the machine and of the user, as a program gets it that starts now. */
export function savedPath(): string {
  const read = (root: bigint, key: string) => {
    const text = Buffer.alloc(LONGEST_PATH);
    const size = Buffer.alloc(4);
    size.writeUInt32LE(text.length);
    const problem = settings().RegGetValueW(
      root,
      wide(key),
      wide("Path"),
      AS_TEXT,
      null,
      text,
      size,
    );
    return problem === 0
      ? (text.toString("utf16le", 0, size.readUInt32LE()).split("\0")[0] ?? "")
      : "";
  };
  return [
    read(
      LOCAL_MACHINE,
      "SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment",
    ),
    read(CURRENT_USER, "Environment"),
  ].join(";");
}
