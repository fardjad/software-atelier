/**
 * `atelier listen`: waits for work for an agent of the user, and prints it. It asks the server of
 * the workspace, and waits while there is none, so it reads and writes no workspace files.
 */
import type { SignalTarget } from "../../model/index.ts";
import {
  LISTEN_PATH,
  type ListenResponse,
  listenResponseSchema,
} from "../protocol/listener.ts";
import {
  captureAtelierCode,
  compareServerCode,
} from "../shared/code-version.ts";
import {
  askWith,
  type Connection,
  type FindConnection,
  isRefusal,
  NotNowError,
} from "../shared/connection.ts";
import type { Program } from "../shared/program.ts";
import { serverHelp } from "../shared/server.ts";
import { serveCommand } from "../shared/shell-quote.ts";

const POLL_MS = 400;
/** A server that restarts is back before this, and nothing is said about it. */
const AWAY_MS = 1000;

const newClaimRequest = () =>
  crypto.randomUUID().replaceAll("-", "").slice(0, 16);

/** The answer, or null if the connection broke or this server has no answer for a listener. */
async function ask(
  connection: Connection,
  body: object,
): Promise<ListenResponse | null> {
  try {
    const response = await askWith(connection, LISTEN_PATH, { body });
    return listenResponseSchema.parse(await response.json());
  } catch (err) {
    if (err instanceof NotNowError) {
      return { kind: "waiting", message: `The listener waits. ${err.message}` };
    }
    if (isRefusal(err)) throw err;
    return null;
  }
}

export async function runListener(options: {
  readonly workspaceDir: string;
  readonly findConnection: FindConnection;
  /** What `--workspace` said, to name it again in the next command. */
  readonly workspaceFlag: string | undefined;
  readonly initiativeId: string | undefined;
  readonly agentId: string | undefined;
  readonly name: string | undefined;
  readonly roles: string[] | undefined;
  readonly shared: boolean;
  readonly target: SignalTarget | undefined;
  readonly once: boolean;
  readonly claimForMs: number | undefined;
  readonly program: Program;
}): Promise<void> {
  const { workspaceDir, initiativeId, agentId, once, program } = options;
  const printError = (text: string) => program.err(`${text}\n`);
  const say = (text: string) => printError(`[atelier] ${text}`);
  if (!agentId) {
    throw new Error(
      "Say which agent listens, so that the user can choose it: atelier listen --agent claude-code --initiative <id> --once. Add --role <role> if it does not take all roles.",
    );
  }
  // Before anything changes on disk, so that a later change shows that this program is older.
  const code = captureAtelierCode();
  const asked = {
    agent: agentId,
    name: options.name,
    roles: options.roles,
    shared: options.shared,
    initiative: initiativeId,
    target: options.target,
    claimForMs: options.claimForMs,
    workspace: options.workspaceFlag,
  };
  let claimRequest = newClaimRequest();
  /** The initiative from before, so that another one with the same id does not get this agent. */
  let localName: string | undefined;
  /** What the listener said that it waits for, to say it once. */
  let waitingFor: string | undefined;
  let awayForMs = 0;
  const warned = new Set<string>();
  const warnOnce = (text: string) => {
    if (!warned.has(text)) printError(text);
    warned.add(text);
  };
  const waitFor = (reason: string) => {
    if (waitingFor !== reason) say(reason);
    waitingFor = reason;
  };

  for (;;) {
    const connection = await options.findConnection();
    const { server } = connection;
    let answer: ListenResponse | null = null;
    let older: string | undefined;
    if (server?.commandSession !== undefined) {
      const compatibility = compareServerCode(
        server.code,
        code,
        server.workspace,
      );
      if (compatibility.older === "server") older = compatibility.message;
      else if (compatibility.older === "caller") {
        throw new Error(
          "This listener runs older code than the server. It takes no more signals. Start it again.",
        );
      } else if (compatibility.older === "unknown") {
        older = `The Atelier server (${server.code.folder}) and this listener (${code.folder}) run different copies of Atelier ${code.version}. Use the same installation for both.`;
      } else if (connection.server) {
        answer = await ask(connection, {
          ...asked,
          session: server.commandSession,
          claimRequest,
          localName,
        });
      }
    } else if (server) {
      older = `The Atelier server runs an earlier version. Restart it with: ${serveCommand(server.workspace)}`;
    }

    if (older) {
      awayForMs = 0;
      waitFor(`The listener waits. ${older}`);
    } else if (!answer) {
      if (!initiativeId) {
        throw new Error(
          `Say with --initiative for which initiative the agent works.`,
        );
      }
      if (awayForMs >= AWAY_MS) {
        waitFor(
          [
            `Waiting for the Atelier server for ${workspaceDir}.`,
            ...("help" in connection
              ? connection.help
              : serverHelp(workspaceDir)),
          ].join("\n"),
        );
      }
      awayForMs += POLL_MS;
    } else if (answer.kind === "refused") {
      throw new Error(answer.error);
    } else if (answer.kind === "waiting") {
      awayForMs = 0;
      waitFor(answer.message);
    } else if (answer.kind !== "retry") {
      awayForMs = 0;
      if (waitingFor) {
        say(`The initiative "${answer.initiative.id}" is here.`);
        waitingFor = undefined;
      }
      localName = answer.initiative.localName;
      for (const warning of answer.warnings) warnOnce(warning);
      for (const held of answer.heldBack) {
        warnOnce(
          `[atelier] Work from initiative "${held}" is held back because its Playbook is not loaded. It continues when the extension that provides it is fixed and the server restarted.`,
        );
      }
      if (answer.kind === "claimed") {
        program.out(`${answer.payload}\n`);
        if (once) return;
        claimRequest = newClaimRequest();
      }
    }
    await program.timers.sleep(POLL_MS);
  }
}
