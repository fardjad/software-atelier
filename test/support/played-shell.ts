/** The shell of an agent, whose commands the test plays. */
import type { BashOperations } from "@earendil-works/pi-coding-agent";

export interface PlayedCommand {
  readonly prints?: string;
  /** Its exit code, or that it goes on until somebody stops it. */
  readonly ends?: number | "never";
}

export interface PlayedShell extends BashOperations {
  /** What it was asked to run. */
  readonly ran: readonly string[];
  /** What still runs. */
  readonly running: ReadonlySet<string>;
}

export function playedShell(
  play: (
    command: string,
    cwd: string,
  ) => PlayedCommand | Promise<PlayedCommand>,
): PlayedShell {
  const ran: string[] = [];
  const running = new Set<string>();
  return {
    ran,
    running,
    exec: async (command, cwd, { onData, signal, timeout }) => {
      ran.push(command);
      const { prints = "", ends = 0 } = await play(command, cwd);
      if (prints) onData(Buffer.from(prints));
      if (ends !== "never") return { exitCode: ends };
      running.add(command);
      try {
        // Pi puts these words after the output.
        if (timeout !== undefined) throw new Error(`timeout:${timeout}`);
        await new Promise((_, reject) => {
          const stop = () => reject(new Error("aborted"));
          if (signal?.aborted) stop();
          else signal?.addEventListener("abort", stop, { once: true });
        });
      } finally {
        running.delete(command);
      }
      return { exitCode: null };
    },
  };
}
