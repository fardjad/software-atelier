/**
 * Runs the server of a program in a pseudo-terminal, and signs in with the link that it prints
 * there, as a user does. Only for programs from `trial-program.ts`, which have no password store.
 */
import { SIGNING_KEY_VARIABLE } from "../src/infrastructure/adapters/access/signing-key-store.ts";
import { CONTROLLER_KEY_VARIABLE } from "../src/infrastructure/controller/controller-key.ts";
import {
  ACCESS_PATH,
  type MakeKey,
  type NewKey,
} from "../src/infrastructure/protocol/access.ts";
import {
  SIGN_IN_PATH,
  type SignedIn,
} from "../src/infrastructure/protocol/sign-in.ts";
import {
  KEY_VARIABLE,
  PUBLIC_KEY_VARIABLE,
} from "../src/infrastructure/shared/connection.ts";
import { hearCtrlC, stopProgram } from "../test/support/stop-program.ts";

export interface SignedInProgram {
  readonly process: Bun.Subprocess;
  /** Lets it clean up, and returns its exit code. */
  readonly stop: () => Promise<number>;
  /** As your browser does it, with your key. */
  readonly fetch: (path: string, init?: RequestInit) => Promise<Response>;
  readonly browserKey: string;
  /** For commands. This key may only read, so it blocks the shell of no role. */
  readonly forCommands: Readonly<Record<string, string>>;
  readonly forController: Readonly<Record<string, string>>;
}

const LIMIT_MS = 30_000;

export async function serveAndSignIn(options: {
  /** All of `serve`, with its port. */
  readonly command: readonly string[];
  readonly cwd: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly url: string;
  /** From `newSecret`. All servers of one program have the same. */
  readonly signingKey: string;
  readonly say?: (text: string) => void;
  /** Also if nobody can sign in, so that the caller can stop it. */
  readonly onStart: (process: Bun.Subprocess) => void;
}): Promise<SignedInProgram> {
  const { command, cwd, env, url, say } = options;
  let said = "";
  hearCtrlC();
  const child = Bun.spawn([...command], {
    cwd,
    env: { ...env, [SIGNING_KEY_VARIABLE]: options.signingKey },
    terminal: {
      // A link is longer than a usual line.
      cols: 400,
      data: (_terminal, data) => {
        const text = Buffer.from(data).toString();
        said += text;
        say?.(text);
      },
    },
  });
  options.onStart(child);

  const code = await linkIn(() => said, child);
  const ask = async <T>(path: string, body: object, key?: string) => {
    const response = await fetch(new URL(path, url), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(key ? { Authorization: `Bearer ${key}` } : {}),
      },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`${path}: ${await response.text()}`);
    return (await response.json()) as T;
  };
  const { key: browserKey } = await ask<SignedIn>(SIGN_IN_PATH, {
    code,
    name: "Check",
  });
  const makeKey = (key: MakeKey) =>
    ask<NewKey>(`${ACCESS_PATH}/keys`, key, browserKey);
  const reading = await makeKey({
    kind: "cli",
    name: "Commands",
    limits: { lists: { allow: [{ permission: "read" }], block: [] } },
  });
  const controller = await makeKey({ kind: "controller", name: "Controller" });
  return {
    process: child,
    stop: async () => {
      // Windows ends a program at once on a signal, so this presses Ctrl+C in its terminal.
      if (process.platform === "win32") await stopProgram(child);
      else child.kill("SIGTERM");
      const code = await Promise.race([child.exited, Bun.sleep(LIMIT_MS)]);
      if (code === undefined) throw new Error("The server does not stop");
      return code;
    },
    browserKey,
    fetch: (path, init = {}) => {
      const headers = new Headers(init.headers);
      headers.set("Authorization", `Bearer ${browserKey}`);
      return fetch(new URL(path, url), { ...init, headers });
    },
    forCommands: {
      [KEY_VARIABLE]: reading.token,
      [PUBLIC_KEY_VARIABLE]: reading.publicKey,
    },
    forController: {
      [CONTROLLER_KEY_VARIABLE]: controller.token,
      [PUBLIC_KEY_VARIABLE]: controller.publicKey,
    },
  };
}

/** The code in the link that the server prints. */
async function linkIn(
  said: () => string,
  child: Bun.Subprocess,
): Promise<string> {
  for (const end = Date.now() + LIMIT_MS; Date.now() < end; ) {
    // The line has to be complete. A terminal of Windows sends a control code after it.
    const code = /#token=([\w-]+)[^\w-]/.exec(said())?.[1];
    if (code) return code;
    if (child.exitCode !== null) break;
    await Bun.sleep(50);
  }
  throw new Error(`The server printed no link: ${said()}`);
}
