/** Starts the process of a simulated instance. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type {
  FromInstance,
  InstanceSetup,
  ToInstance,
} from "./instance-protocol.ts";

export interface InstanceProcess {
  readonly send: (message: ToInstance) => void;
  readonly stop: () => void;
}

export type StartInstance = (
  setup: Omit<InstanceSetup, "home">,
  events: {
    readonly onMessage: (message: FromInstance) => void;
    /** `problem` is the end of what the process reported as errors. */
    readonly onExit: (problem: string) => void;
  },
) => InstanceProcess;

const ENTRY = fileURLToPath(new URL("simulated-instance.ts", import.meta.url));
const KEPT_ERRORS = 2_000;

export const startInstanceProcess: StartInstance = (setup, events) => {
  const home = mkdtempSync(join(tmpdir(), "atelier-instance-"));
  const child = Bun.spawn(
    [
      process.execPath,
      // The project can have .env files, which are not for this process.
      "--no-env-file",
      ENTRY,
      JSON.stringify({ ...setup, home }),
    ],
    {
      cwd: setup.cwd,
      // No keys of the user, so Pi cannot reach a real model.
      env: {
        PATH: process.env.PATH ?? "",
        LANG: process.env.LANG ?? "C.UTF-8",
        HOME: home,
        TMPDIR: tmpdir(),
        TERM: "xterm-256color",
        COLORTERM: "truecolor",
        PI_OFFLINE: "1",
        PI_CLIPBOARD_OSC52: "1",
      },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      serialization: "json",
      ipc: (message) => events.onMessage(message as FromInstance),
    },
  );
  let problem = "";
  const errors = (async () => {
    const decoder = new TextDecoder();
    for await (const chunk of child.stderr) {
      problem = (problem + decoder.decode(chunk, { stream: true })).slice(
        -KEPT_ERRORS,
      );
    }
  })();
  // Pi copies text with a control sequence on its standard output, for the terminal of the user.
  void (async () => {
    const decoder = new TextDecoder();
    for await (const chunk of child.stdout) {
      events.onMessage({
        type: "draw",
        data: decoder.decode(chunk, { stream: true }),
      });
    }
  })();
  void child.exited.then(async () => {
    await errors;
    rmSync(home, { recursive: true, force: true });
    events.onExit(problem.trim());
  });
  return {
    send: (message) => {
      if (child.exitCode === null && !child.killed) child.send(message);
    },
    stop: () => child.kill(),
  };
};
