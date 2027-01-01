/** Runs a command as the server does, without a connection and without a process. */
import { InMemoryEventBus } from "../../src/infrastructure/adapters/events/in-memory-event-bus.ts";
import { MermaidDiagramValidator } from "../../src/infrastructure/adapters/validation/mermaid-diagram-validator.ts";
import { commandResponseSchema } from "../../src/infrastructure/protocol/commands.ts";
import { commandRoute } from "../../src/infrastructure/web-server/command-route.ts";
import { Gate } from "../../src/infrastructure/web-server/gate.ts";
import { listenRoute } from "../../src/infrastructure/web-server/listen-route.ts";
import {
  allowExtensions,
  MACHINE,
  testExtensionHost,
} from "./allowed-extensions.ts";
import { createTestUseCases } from "./atelier.ts";
import { testDisk } from "./memory-disk.ts";
import type { ListenerWork } from "./server.ts";
import { signInTo } from "./signed-in.ts";
import { repositoryOf } from "./workspace.ts";

const SESSION = "test";

async function open(dir: string) {
  const useCases = createTestUseCases(
    repositoryOf(dir),
    new InMemoryEventBus(),
    { origin: "browser", diagramValidator: new MermaidDiagramValidator() },
  );
  await allowExtensions(dir);
  const host = testExtensionHost(dir, useCases);
  await host.load();
  const gate = await Gate.open(useCases, dir, MACHINE, host);
  const shared = {
    gate,
    useCases,
    session: SESSION,
    codeChanged: () => false,
    warnings: host.warnings,
  };
  const routes = {
    command: commandRoute({ ...shared, workspaceDir: dir, disk: testDisk }),
    listen: listenRoute(shared),
  };
  return async (route: keyof typeof routes, body: object, token: string) => {
    const request = new Request("http://localhost/api/command", {
      method: "POST",
      body: JSON.stringify({ session: SESSION, ...body }),
    });
    const answer = await routes[route](request, await gate.enter(token));
    return answer.json();
  };
}

const opened = new Map<string, ReturnType<typeof open>>();

/** What the server answers to a program on this machine, where Sam is signed in. */
async function ask(
  dir: string,
  ...[route, body]: [route: "command" | "listen", body: object]
): Promise<unknown> {
  const { cli } = await signInTo(dir);
  const program = opened.get(dir) ?? open(dir);
  opened.set(dir, program);
  return (await program)(route, body, cli.token);
}

/**
 * What `atelier <args>` prints for Sam in this workspace, and its exit code. `test/real/cli.real.ts`
 * checks the way from a real process to here.
 */
export async function runCommand(
  dir: string,
  ...args: readonly string[]
): Promise<{
  readonly stdout: string;
  readonly stderr: string;
  readonly code: number;
}> {
  const { stdout, stderr, error, failed } = commandResponseSchema.parse(
    await ask(dir, "command", { argv: args, workspace: dir }),
  );
  return {
    stdout,
    stderr: error === undefined ? stderr : `${stderr}${error}\n`,
    code: failed ? 1 : 0,
  };
}

/** The work that an external agent of Sam gets when it listens, or null if there is none. */
export async function listenOnce(
  dir: string,
  initiative: string,
  agent = "tester",
): Promise<ListenerWork | null> {
  const answer = (await ask(dir, "listen", {
    initiative,
    agent,
    claimRequest: crypto.randomUUID().replaceAll("-", "").slice(0, 16),
  })) as { readonly kind: string; readonly payload?: string };
  if (answer.kind === "nothing") return null;
  if (answer.kind !== "claimed" || !answer.payload) {
    throw new Error(JSON.stringify(answer));
  }
  return JSON.parse(answer.payload);
}
