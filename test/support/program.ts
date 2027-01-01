/**
 * Runs `atelier` in the process of the test, on the machine where Sam is signed in. It does all
 * that the program does, but without the start of a process, which takes a tenth of a second.
 * `test/cli.test.ts` checks that the program itself starts, prints, and ends.
 */
import { setSystemTime } from "bun:test";
import { runCli } from "../../src/cli.ts";
import type { Machine } from "../../src/infrastructure/shared/machine.ts";
import type { PlaybookBundle } from "../../src/model/index.ts";
import { EMBEDDED_PLAYBOOK_BUNDLES } from "../../src/playbooks/index.ts";
import { MACHINE } from "./allowed-extensions.ts";
import { PATIENCE_MS } from "./patience.ts";

export interface ProgramOptions {
  readonly env?: Readonly<Record<string, string>>;
  /** The folder that it runs in. */
  readonly cwd?: string;
  /** What another program passes on to it. */
  readonly input?: string;
  readonly machine?: Machine;
  readonly playbooks?: readonly PlaybookBundle[];
  /** Whenever it waits, the time of the whole test moves on. Put it back with `setSystemTime()`. */
  readonly movesTime?: boolean;
}

/** Long enough for a program that waits to look again a few times. */
export const aMoment = (): Promise<void> => Bun.sleep(40);

class Stopped extends Error {}

export interface StartedProgram {
  /** What it printed until now. */
  readonly out: () => string;
  readonly err: () => string;
  /** Waits until it printed this. */
  readonly waitFor: (key: "out" | "err", text: string) => Promise<void>;
  /** The exit code. */
  readonly ended: Promise<number>;
  /** Ends one that waits, such as a listener. */
  readonly stop: () => Promise<void>;
}

export function startHere(
  args: readonly string[],
  options: ProgramOptions = {},
): StartedProgram {
  const { env = {}, cwd = process.cwd(), input = "" } = options;
  let out = "";
  let err = "";
  let code = 0;
  let stopped = false;
  const run = async () => {
    try {
      await runCli(args, {
        playbooks: options.playbooks ?? EMBEDDED_PLAYBOOK_BUNDLES,
        machine: options.machine ?? MACHINE,
        program: {
          env,
          folder: cwd,
          timers: {
            after: () => () => {},
            every: () => () => {},
            sleep: async (ms) => {
              if (options.movesTime) setSystemTime(Date.now() + ms);
              await Bun.sleep(2);
              if (stopped) throw new Stopped();
            },
          },
          out: (text) => {
            out += text;
          },
          err: (text) => {
            err += text;
          },
          readSecret: async () => input,
          fail: () => {
            code = 1;
          },
        },
      });
    } catch (error) {
      if (error instanceof Stopped) return 143;
      err += `${error instanceof Error ? error.message : String(error)}\n`;
      return 1;
    }
    return code;
  };
  const ended = run();
  const waitFor = async (key: "out" | "err", text: string) => {
    const end = performance.now() + PATIENCE_MS;
    while (!(key === "out" ? out : err).includes(text)) {
      if (performance.now() > end) throw new Error(`Not said: ${err}`);
      await Bun.sleep(2);
    }
  };
  return {
    out: () => out,
    err: () => err,
    waitFor,
    ended,
    stop: async () => {
      stopped = true;
      await ended;
    },
  };
}

export async function runHere(
  args: readonly string[],
  options?: ProgramOptions,
): Promise<{
  readonly out: string;
  readonly err: string;
  readonly code: number;
}> {
  const program = startHere(args, options);
  const code = await program.ended;
  return { out: program.out(), err: program.err(), code };
}
