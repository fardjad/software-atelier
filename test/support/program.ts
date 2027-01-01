/**
 * Runs `atelier` in the process of the test, on the machine where Sam is signed in. It does all
 * that the program does, but without the start of a process, which takes a tenth of a second.
 * `test/real/cli.real.ts` checks that the program itself starts, prints, and ends.
 */

import { runCli } from "../../src/cli.ts";
import { BUN_OPTIONS } from "../../src/infrastructure/controller/bun-options.ts";
import type { Machine } from "../../src/infrastructure/shared/machine.ts";
import type { Timers } from "../../src/infrastructure/shared/timers.ts";
import type { PlaybookBundle } from "../../src/model/index.ts";
import { EMBEDDED_PLAYBOOK_BUNDLES } from "../../src/playbooks/index.ts";
import { MACHINE } from "./allowed-extensions.ts";
import { moveTime } from "./clock.ts";
import { turn, until } from "./turns.ts";

export interface ProgramOptions {
  readonly env?: Readonly<Record<string, string>>;
  /** The folder that it runs in. */
  readonly cwd?: string;
  /** What another program passes on to it. */
  readonly input?: string;
  readonly machine?: Machine;
  readonly playbooks?: readonly PlaybookBundle[];
  /** For a command that does more than wait now and then, such as `controller`. */
  readonly timers?: Timers;
  /** The options of Bun that it was started with. */
  readonly bunOptions?: readonly string[];
  /** Whenever it waits, the time of the whole test moves on. */
  readonly movesTime?: boolean;
}

class Stopped extends Error {}

export interface StartedProgram {
  /** What it printed until now. */
  readonly out: () => string;
  readonly err: () => string;
  /** Waits until it printed this. */
  readonly waitFor: (key: "out" | "err", text: string) => Promise<void>;
  /** The exit code. */
  readonly ended: Promise<number>;
  /** Presses Ctrl+C. */
  readonly press: () => void;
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
  const stops = new Set<() => void>();
  const exited = Promise.withResolvers<number>();
  const press = () => {
    for (const stop of stops) stop();
  };
  const run = async () => {
    try {
      await runCli(args, {
        playbooks: options.playbooks ?? EMBEDDED_PLAYBOOK_BUNDLES,
        machine: options.machine ?? MACHINE,
        program: {
          env,
          folder: cwd,
          timers: options.timers ?? {
            after: () => () => {},
            every: () => () => {},
            sleep: async (ms) => {
              if (options.movesTime) moveTime(ms);
              await turn();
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
          inTerminal: false,
          bunOptionsWork: async () => true,
          bunOptions: options.bunOptions ?? BUN_OPTIONS,
          onStop: (stop) => {
            stops.add(stop);
            return () => void stops.delete(stop);
          },
          exit: (exitCode) => {
            code = exitCode;
            exited.resolve(exitCode);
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
  const ended = Promise.race([run(), exited.promise]);
  const waitFor = async (key: "out" | "err", text: string) => {
    await until(text, () => (key === "out" ? out : err).includes(text)).catch(
      () => {
        throw new Error(`It did not say "${text}": ${out}${err}`);
      },
    );
  };
  return {
    out: () => out,
    err: () => err,
    waitFor,
    ended,
    press,
    stop: async () => {
      stopped = true;
      press();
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

/** Runs a command as the page shows it. The pages only use quotes that keep words together. */
export function runAsShown(command: string, dir: string) {
  const words = command
    .replaceAll("\\\n", " ")
    .matchAll(/'([^']*)'|"([^"$`\\]*)"|[^\s'"]+/g);
  const args = [...words].map(
    ([word, single, double]) => single ?? double ?? word,
  );
  return runHere(args.slice(1), { env: { ATELIER_WORKSPACE: dir } });
}
