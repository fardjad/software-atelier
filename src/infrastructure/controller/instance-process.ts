/**
 * Starts the process of an instance. Pi itself is only loaded over there, so the controller starts
 * the file in `instance/` by its path and never imports it.
 */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { account } from "../adapters/account.ts";
import {
  getEmbeddedAssets,
  INSTANCE_ARGUMENT,
} from "../adapters/embedded-assets.ts";
import { DISK } from "../adapters/persistence/disk.ts";
import type { FromInstance } from "../protocol/controller.ts";
import {
  commandsOfInstance,
  type InstanceCommands,
  MARK_VARIABLE,
} from "../shared/commands.ts";
import { getErrorMessage } from "../shared/errors.ts";
import { withoutKeyVariables } from "../shared/model-variables.ts";
import { createPeer } from "../shared/peer.ts";
import { BUN_OPTIONS } from "./bun-options.ts";
import type { StartInstance } from "./controller.ts";

const ENTRY = fileURLToPath(new URL("instance/instance.ts", import.meta.url));
/** The standalone program starts itself. Otherwise the project could have files that Bun loads. */
const command = (): readonly string[] =>
  getEmbeddedAssets()
    ? [process.execPath, INSTANCE_ARGUMENT]
    : [process.execPath, ...BUN_OPTIONS, ENTRY];

/** Writes the files that Pi reads into a folder, if they are part of the program. */
function unpackPi(home: string): Readonly<Record<string, string>> {
  const files = getEmbeddedAssets()?.piFiles;
  if (!files) return {};
  const dir = join(home, "pi-package");
  for (const [name, from] of Object.entries(files)) {
    const to = join(dir, name);
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, readFileSync(from));
  }
  return { PI_PACKAGE_DIR: dir };
}

const KEPT_ERRORS = 2_000;

/**
 * The folder where the user keeps skills and MCP servers for Pi. Outside of a terminal, an agent
 * can have started the controller and chosen its variables, so the folder comes from the account.
 */
export function piDir(
  env: Readonly<Record<string, string | undefined>>,
  inTerminal: boolean,
): string {
  const home = account()?.home;
  return !inTerminal && home
    ? join(home, ".pi", "agent")
    : (env.PI_CODING_AGENT_DIR ?? join(env.HOME ?? homedir(), ".pi", "agent"));
}

export function createStartInstance(
  options: {
    /** Pi waits this long before it repeats a failed request, and then longer. */
    readonly retryDelayMs?: number;
    /** An instance that does not shut down in this time is ended. */
    readonly quitMs?: number;
    readonly env?: Readonly<Record<string, string | undefined>>;
    readonly piFolder?: string;
    readonly privateDirs?: readonly string[];
    readonly workspaceDir?: string;
  } = {},
): StartInstance {
  const { retryDelayMs, quitMs = 5_000, env = process.env } = options;
  const { piFolder = piDir(env, true), privateDirs = [] } = options;
  return (setup, events) => {
    const home = mkdtempSync(join(tmpdir(), "atelier-instance-"));
    const mark = crypto.randomUUID();
    let leaving = false;
    const peer = createPeer({
      send: (message) => {
        if (child.exitCode === null && !leaving) child.send(message);
      },
      answer: async (name, input) =>
        name === "setup"
          ? {
              ...setup,
              home,
              piDir: piFolder,
              privateDirs,
              workspaceDir: options.workspaceDir ?? join(setup.cwd, ".atelier"),
              ...(retryDelayMs ? { retryDelayMs } : {}),
            }
          : events.answer(name, input),
      hear: (name, data) =>
        events.hear(name as keyof FromInstance, data as never),
    });
    const child = Bun.spawn([...command()], {
      cwd: setup.cwd,
      env: {
        ...withoutKeyVariables(env),
        [MARK_VARIABLE]: mark,
        // Settings and logins that the user has for Pi are not for this process.
        PI_CODING_AGENT_DIR: join(home, "pi"),
        ...unpackPi(home),
        PI_OFFLINE: "1",
        PI_CLIPBOARD_OSC52: "1",
        TERM: "xterm-256color",
        COLORTERM: "truecolor",
      },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      serialization: "json",
      ipc: (message) => peer.receive(message),
    });
    let problem = "";
    const end = (signal: "SIGTERM" | "SIGKILL") => {
      // Windows ends a process at once, whatever the signal is. Without its channel, an instance
      // stops by itself on every system.
      if (process.platform === "win32" && signal === "SIGTERM") {
        leaving = true;
        child.disconnect();
      } else child.kill(signal);
    };
    let commands: InstanceCommands | undefined;
    try {
      commands = commandsOfInstance(mark, child.pid);
    } catch (error) {
      problem = `${getErrorMessage(error)}\n`;
      end("SIGKILL");
    }
    const errors = (async () => {
      const decoder = new TextDecoder();
      for await (const chunk of child.stderr) {
        problem = (problem + decoder.decode(chunk, { stream: true })).slice(
          -KEPT_ERRORS,
        );
      }
    })();
    // Pi copies text with a control sequence on its standard output, for the terminal of the user.
    const drawn = (async () => {
      const decoder = new TextDecoder();
      for await (const chunk of child.stdout) {
        events.hear("draw", { text: decoder.decode(chunk, { stream: true }) });
      }
    })();
    const ended = child.exited.then(async () => {
      peer.close();
      // A command can keep these open, so end the commands first.
      await commands?.end();
      await Promise.race([Promise.all([errors, drawn]), Bun.sleep(500)]);
      await DISK.removeTree(home).catch((error) => {
        // The controller has to know that the instance ended, also if this folder stays.
        problem += `\nIts folder could not be deleted. ${getErrorMessage(error)}`;
      });
      events.onExit(problem.trim());
    });
    return {
      tell: (name, data) => peer.tell(name, data),
      freeze: (frozen) => {
        // The instance starts nothing new, and what it started before stands still.
        peer.tell("freeze", { frozen });
        commands?.freeze(frozen);
      },
      quit: async () => {
        end("SIGTERM");
        await Promise.race([child.exited, Bun.sleep(quitMs)]);
        if (child.exitCode === null) end("SIGKILL");
        await ended;
      },
    };
  };
}
