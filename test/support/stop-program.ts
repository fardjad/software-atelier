/**
 * Ends a program as a user does, so that it can clean up. Windows has no signals: there, a program
 * only hears of Ctrl+C that somebody types in its terminal, and `kill` ends it at once.
 */
import { dlopen } from "bun:ffi";
import type { Subprocess } from "bun";

const isWindows = process.platform === "win32";

/** Lets the programs that this one starts from now on hear of Ctrl+C. Only Windows needs it. */
export function hearCtrlC(): void {
  if (!isWindows) return;
  // A program inherits that it ignores Ctrl+C, such as from a server for SSH. This ends that.
  const { symbols, close } = dlopen("kernel32.dll", {
    SetConsoleCtrlHandler: { args: ["ptr", "i32"], returns: "i32" },
  });
  symbols.SetConsoleCtrlHandler(null, 0);
  close();
}

/** How to start a program that `stopProgram` ends. */
export function canBeStopped(): Bun.Spawn.SpawnOptions<
  "ignore",
  "ignore",
  "inherit"
> {
  if (!isWindows) return { stdout: "ignore", stderr: "inherit" };
  hearCtrlC();
  return { terminal: { cols: 120, rows: 40 } };
}

/** What `child.signalCode ?? child.exitCode` says about a program that somebody ended at once. */
export const KILLED = isWindows ? 1 : "SIGKILL";

export async function stopProgram(
  child: Subprocess,
  signal: "SIGINT" | "SIGTERM" = "SIGINT",
): Promise<void> {
  if (child.terminal) child.terminal.write("\x03");
  else child.kill(signal);
}

export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
