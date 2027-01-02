/** `atelier controller`: runs the agents of one initiative in this terminal. */

import { WorkspaceVersionError } from "../../application/workspace/index.ts";
import { accountConfigFolder } from "../adapters/access/config-folder.ts";
import { createKeySuppliers } from "../adapters/key-suppliers.ts";
import { linkFolder } from "../adapters/open-browser.ts";
import { needsTrust } from "../adapters/project-trust.ts";
import { systemSecretStore } from "../adapters/secret-store.ts";
import type { ControllerSetup, KeyExtension } from "../protocol/controller.ts";
import { captureAtelierCode } from "../shared/code-version.ts";
import type { Machine } from "../shared/machine.ts";
import { listExtensions } from "../shared/pi-extensions.ts";
import type { Program } from "../shared/program.ts";
import { shownAddress } from "../shared/server.ts";
import { serveCommand } from "../shared/shell-quote.ts";
import type { Timers } from "../shared/timers.ts";
import { linkToApp } from "./app-link.ts";
import { bunOptionsProblem } from "./bun-options.ts";
import { createController } from "./controller.ts";
import {
  type ControllerConnection,
  controllerConnection,
} from "./controller-key.ts";
import { createStartInstance, piDir } from "./instance-process.ts";
import { createModelAccesses } from "./model-access.ts";
import { openProjectKeys, savedKeysOf } from "./project-keys.ts";
import { createToolSearch } from "./tool-search.ts";

/** `bun run` passes Ctrl+C on, although the terminal already sent it, so it arrives twice. */
const SAME_PRESS_MS = 300;
/** A server that starts at the same time is there before that. */
const SAYS_THAT_IT_WAITS_AFTER_MS = 1000;

/** The server stops controllers if its workspace needs an upgrade, and has the text about it. */
async function versionProblem({
  url,
  key,
}: ControllerConnection): Promise<WorkspaceVersionError | null> {
  try {
    const { versionsDiffer, error, prompt } = (await (
      await fetch(new URL("/api/saved-keys", url), {
        headers: key ? { Authorization: `Bearer ${key}` } : {},
      })
    ).json()) as {
      readonly versionsDiffer?: boolean;
      readonly error?: string;
      readonly prompt?: string;
    };
    return versionsDiffer
      ? new WorkspaceVersionError(error ?? "", prompt)
      : null;
  } catch {
    return null;
  }
}

/** Whether no server was there, or it ended meanwhile. */
export const isAway = (error: unknown): boolean =>
  [
    "ConnectionRefused",
    "ConnectionClosed",
    "ConnectionReset",
    "ConnectionAborted",
    "ECONNREFUSED",
    "ECONNRESET",
    "ECONNABORTED",
    // Bun says this on Windows if nobody listens.
    "FailedToOpenSocket",
  ].includes((error as NodeJS.ErrnoException).code ?? "");

/** Tries it until the server answers. */
async function openWhenThere<T>(
  find: () => Promise<ControllerConnection | null>,
  open: (connection: ControllerConnection) => Promise<T>,
  stopped: () => boolean,
  timers: Timers,
): Promise<{ connection: ControllerConnection; value: T } | undefined> {
  while (!stopped()) {
    const connection = await find();
    if (connection && !stopped()) {
      try {
        return { connection, value: await open(connection) };
      } catch (error) {
        const problem = await versionProblem(connection);
        if (problem) throw problem;
        if (!isAway(error)) throw error;
      }
    }
    await timers.sleep(250);
  }
}

/** Returns when the controller has stopped. */
export async function runController(options: {
  readonly initiativeId: string;
  readonly workspaceDir: string;
  readonly url?: string;
  readonly machine?: Machine;
  readonly program: Program;
}): Promise<void> {
  const { initiativeId, workspaceDir, machine, program } = options;
  const { env, timers, inTerminal } = program;
  const say = (text: string) => program.out(`[atelier] ${text}\n`);
  const piFolder = machine?.piDir ?? piDir(env, inTerminal);
  const problem = await bunOptionsProblem(
    program.bunOptions,
    program.bunOptionsWork,
  );
  if (problem) throw new Error(problem);
  const { fingerprint } = captureAtelierCode();
  const systemStore = machine?.secrets ?? systemSecretStore({ inTerminal });
  // Only a controller needs it. This is the MCP client of Pi, and not Pi itself.
  const { createMcpConnections } = await import(
    "../adapters/mcp/pi-connections.ts"
  );
  let extensions: readonly KeyExtension[] = [];
  let refused: string | undefined;
  const { promise: finished, resolve: finish } = Promise.withResolvers<void>();
  let askedAt: number | undefined;
  const onSignal = () => {
    if (askedAt !== undefined) {
      if (performance.now() - askedAt > SAME_PRESS_MS) program.exit(130);
      return;
    }
    askedAt = performance.now();
    say("Stopping. Press Ctrl+C again to stop without waiting.");
    finish();
  };
  const connection = controllerConnection({
    workspaceDir,
    url: options.url,
    store: systemStore,
    machine,
    say,
    hasStopped: () => askedAt !== undefined,
    timers,
  });
  let isLate = false;
  const stopWaiting = timers.after(SAYS_THAT_IT_WAITS_AFTER_MS, () => {
    isLate = true;
  });
  let saidThatItWaits = false;
  const find = async () => {
    const found = await connection();
    if (found) saidThatItWaits = true;
    else if (!saidThatItWaits && isLate) {
      saidThatItWaits = true;
      say(
        `Waiting for the Atelier server ${options.url ? `at ${options.url}` : `for ${workspaceDir}`}. Start it with: ${serveCommand(workspaceDir, options.url ? ` --port ${new URL(options.url).port}` : "")}`,
      );
    }
    return found;
  };
  const stopListening = program.onStop(onSignal);
  try {
    // Keys of deleted initiatives are removed first, also if this one does not exist.
    const opened = await Promise.race([
      openWhenThere(
        find,
        (connection) =>
          openProjectKeys({
            store: systemStore,
            list: savedKeysOf(connection, initiativeId),
            log: say,
          }),
        () => askedAt !== undefined,
        timers,
      ),
      finished.then(() => undefined),
    ]);
    if (opened === undefined) return;
    if (opened.value === null) {
      throw new Error(`There is no initiative "${initiativeId}".`);
    }
    const store = opened.value;
    let { url } = opened.connection;

    let saidThatPlaceIsKept = false;
    const app = linkToApp({
      find,
      initiativeId,
      controllerId: crypto.randomUUID(),
      code: fingerprint,
      hear: (name, data) => {
        if (name === "setup")
          extensions = (data as ControllerSetup).keyExtensions;
        controller.hear(name, data);
      },
      onConnection: (connected, at) => {
        if (connected) url = at;
        say(
          connected
            ? `Connected to ${shownAddress(url)}. Press Ctrl+C to stop.`
            : "The Atelier server is away. The agents continue for now, and pause before their tasks could go to others.",
        );
        controller.onConnection(connected);
      },
      onPlaceKept: () => {
        if (saidThatPlaceIsKept) return;
        saidThatPlaceIsKept = true;
        say(
          "Another controller ran for this initiative until now. This one starts when it is clear that the other does not come back, which takes at most a minute.",
        );
      },
      onRefused: (reason) => {
        refused = reason;
        finish();
      },
      timers,
    });
    const controller = createController({
      app,
      startInstance: createStartInstance({
        piFolder,
        workspaceDir,
        privateDirs: [
          machine?.configFolder ?? accountConfigFolder(),
          linkFolder(),
        ].filter((dir) => dir !== null),
      }),
      extensions: () =>
        listExtensions(piFolder, machine?.disk).map((e) => e.name),
      log: say,
      timers,
      tools: machine?.tools ?? createToolSearch(),
      get appUrl() {
        return url;
      },
      servers: ({ cwd }, events) =>
        createMcpConnections({
          cwd,
          piDir: piFolder,
          disk: machine?.disk,
          store,
          log: say,
          ...events,
        }),
      needsTrust: ({ cwd }) => needsTrust(cwd, options.machine?.disk),
      askForTrust: (project) =>
        say(
          `${project} brings its own skills or MCP servers, which can run programs. Agents work without them until an admin trusts the project in the browser.`,
        ),
      access: () =>
        createModelAccesses({
          store,
          suppliers: createKeySuppliers({
            initiativeId,
            extensions: () => extensions,
            isAllowed: async (code) =>
              (await app.callWhenBack("extensionAllowed", code)) === true,
            disk: options.machine?.disk,
          }),
          env,
          onChange: () => controller.hear("access", null),
          log: say,
        }),
    });

    await finished;
    await controller.stop();
    // Let the last message leave.
    await timers.sleep(20);
    app.close();
    if (refused) {
      throw (
        (await versionProblem({ ...opened.connection, url })) ??
        new Error(refused)
      );
    }
  } finally {
    stopWaiting();
    stopListening();
  }
}
