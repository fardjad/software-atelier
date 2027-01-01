/** What a command has from the process that it runs in. A test gives it something else. */
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { TIMERS, type Timers } from "./timers.ts";

export interface Program {
  readonly env: Readonly<Record<string, string | undefined>>;
  /** Relative paths start here. */
  readonly folder: string;
  readonly timers: Timers;
  /** Prints a result, which another program can read. */
  readonly out: (text: string) => void;
  /** Prints everything else. */
  readonly err: (text: string) => void;
  /** Asks a person, or reads what another program passes on. Nothing shows it. */
  readonly readSecret: (question: string) => Promise<string>;
  /** Ends with the exit code 1, but goes on until then. */
  readonly fail: () => void;
  /** Whether a person sees what it prints, and can type. */
  readonly inTerminal: boolean;
  /** The options of Bun that it was started with. */
  readonly bunOptions: readonly string[];
  /** Whether these options work. Without it, Atelier tries them with another process. */
  readonly bunOptionsWork?: () => Promise<boolean>;
  /** Calls back when somebody asks it to stop, such as with Ctrl+C. Returns how to end that. */
  readonly onStop: (stop: () => void) => () => void;
  /** Ends at once, without cleaning up. */
  readonly exit: (code: number) => void;
}

const STOP_SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

export const PROCESS: Program = {
  env: process.env,
  get folder() {
    return process.cwd();
  },
  timers: TIMERS,
  out: (text) => void process.stdout.write(text),
  err: (text) => void process.stderr.write(text),
  readSecret: (question) =>
    process.stdin.isTTY ? askHidden(question) : Bun.stdin.text(),
  fail: () => {
    process.exitCode = 1;
  },
  get inTerminal() {
    return Boolean(process.stdin.isTTY && process.stdout.isTTY);
  },
  bunOptions: process.execArgv,
  onStop: (stop) => {
    // A handler also gets the name of the signal, which is nothing for the caller.
    const onSignal = () => stop();
    for (const name of STOP_SIGNALS) process.on(name, onSignal);
    return () => {
      for (const name of STOP_SIGNALS) process.off(name, onSignal);
    };
  },
  exit: (code) => process.exit(code),
};

async function askHidden(question: string): Promise<string> {
  process.stderr.write(question);
  const hidden = new Writable({ write: (_chunk, _encoding, done) => done() });
  const prompt = createInterface({
    input: process.stdin,
    output: hidden,
    terminal: true,
  });
  const { promise: stopped, reject } = Promise.withResolvers<never>();
  prompt.once("SIGINT", () => reject(new Error("Nothing was saved.")));
  try {
    return await Promise.race([prompt.question(""), stopped]);
  } finally {
    prompt.close();
    process.stderr.write("\n");
  }
}
