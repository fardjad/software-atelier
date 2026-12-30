/** `atelier controller`: runs the agents of one initiative in this terminal. */

import { createInterface, type Interface } from "node:readline";
import { WorkspaceVersionError } from "../../application/workspace/index.ts";
import { createKeySuppliers } from "../adapters/key-suppliers.ts";
import { openProjectTrust } from "../adapters/project-trust.ts";
import { systemSecretStore } from "../adapters/secret-store.ts";
import type { ControllerSetup, KeyExtension } from "../protocol/controller.ts";
import { captureAtelierCode } from "../shared/code-version.ts";
import { listExtensions } from "../shared/pi-extensions.ts";
import { serveCommand } from "../shared/shell-quote.ts";
import { findWebApp } from "../shared/web-app.ts";
import { linkToApp } from "./app-link.ts";
import { bunOptionsProblem } from "./bun-options.ts";
import { createController } from "./controller.ts";
import { createStartInstance, piDir } from "./instance-process.ts";
import { createModelAccesses } from "./model-access.ts";
import { openProjectKeys, savedKeysOf } from "./project-keys.ts";

/** `bun run` passes Ctrl+C on, although the terminal already sent it, so it arrives twice. */
const SAME_PRESS_MS = 300;

const say = (text: string) => console.log(`[atelier] ${text}`);

/** The web app stops controllers if its workspace needs an upgrade, and has the text about it. */
async function versionProblem(
  url: string,
): Promise<WorkspaceVersionError | null> {
  try {
    const { versionsDiffer, error, prompt } = (await (
      await fetch(new URL("/api/initiatives", url))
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

/** Tries it until the web app answers. */
async function openWhenThere<T>(
  address: () => Promise<string | null>,
  open: (url: string) => Promise<T>,
  stopped: () => boolean,
): Promise<{ url: string; value: T } | undefined> {
  while (!stopped()) {
    const url = await address();
    if (url && !stopped()) {
      try {
        return { url, value: await open(url) };
      } catch (error) {
        const problem = await versionProblem(url);
        if (problem) throw problem;
        const err = error as NodeJS.ErrnoException;
        if (
          ![
            "ConnectionRefused",
            "ConnectionClosed",
            "ECONNREFUSED",
            "ECONNRESET",
          ].includes(err.code ?? "")
        )
          throw error;
      }
    }
    await Bun.sleep(250);
  }
}

/** Returns when the controller has stopped. */
export async function runController(options: {
  readonly initiativeId: string;
  readonly workspaceDir: string;
  readonly url?: string;
}): Promise<void> {
  const { initiativeId, workspaceDir } = options;
  const address = async () =>
    options.url ?? (await findWebApp(workspaceDir))?.url ?? null;
  const problem = await bunOptionsProblem();
  if (problem) throw new Error(problem);
  const { fingerprint } = captureAtelierCode();
  const systemStore = systemSecretStore();
  // Only a controller needs it. This is the MCP client of Pi, and not Pi itself.
  const { createMcpConnections } = await import(
    "../adapters/mcp/pi-connections.ts"
  );
  let extensions: readonly KeyExtension[] = [];
  let answers: Interface | undefined;
  let refused: string | undefined;
  const { promise: finished, resolve: finish } = Promise.withResolvers<void>();
  const waitingNote = setTimeout(
    () =>
      say(
        `Waiting for the web app ${options.url ? `at ${options.url}` : `for ${workspaceDir}`}. Start it with: ${serveCommand(workspaceDir)}${options.url ? ` --port ${new URL(options.url).port}` : ""}`,
      ),
    1000,
  );

  let askedAt: number | undefined;
  const onSignal = () => {
    if (askedAt !== undefined) {
      if (performance.now() - askedAt > SAME_PRESS_MS) process.exit(130);
      return;
    }
    askedAt = performance.now();
    say("Stopping. Press Ctrl+C again to stop without waiting.");
    finish();
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
  process.on("SIGHUP", onSignal);
  try {
    // Keys of deleted initiatives are removed first, also if this one does not exist.
    const opened = await Promise.race([
      openWhenThere(
        address,
        (url) =>
          openProjectKeys({
            store: systemStore,
            list: savedKeysOf(url, initiativeId),
            log: say,
          }),
        () => askedAt !== undefined,
      ),
      finished.then(() => undefined),
    ]);
    clearTimeout(waitingNote);
    if (opened === undefined) return;
    if (opened.value === null) {
      throw new Error(`There is no initiative "${initiativeId}".`);
    }
    const store = opened.value;
    let url = opened.url;

    const app = linkToApp({
      url: options.url ?? address,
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
        clearTimeout(waitingNote);
        say(
          connected
            ? `Connected to ${url}. Press Ctrl+C to stop.`
            : "The web app is away. The agents continue for now, and pause before their tasks could go to others.",
        );
        controller.onConnection(connected);
      },
      onRefused: (reason, at) => {
        url = at;
        refused = reason;
        finish();
      },
    });
    const controller = createController({
      app,
      startInstance: createStartInstance(),
      extensions: () => listExtensions(piDir()).map((e) => e.name),
      log: say,
      get appUrl() {
        return url;
      },
      servers: ({ cwd }, events) =>
        createMcpConnections({
          cwd,
          piDir: piDir(),
          store,
          log: say,
          ...events,
        }),
      trust: ({ cwd }) => openProjectTrust(cwd),
      askForTrust: (project) => {
        say(
          `${project} brings its own skills or MCP servers, which can run programs. Agents work without them until you trust the project.`,
        );
        if (!process.stdin.isTTY) return say("Answer in the browser.");
        say("Do you trust it? Type yes or no here, or answer in the browser.");
        answers = createInterface({ input: process.stdin });
        // It would take Ctrl+C from the terminal otherwise.
        answers.on("SIGINT", () => process.emit("SIGINT"));
        answers.on("line", (line) => {
          const typed = line.trim().toLowerCase();
          if (!["y", "yes", "n", "no"].includes(typed)) return;
          controller.hear("act", {
            type: "trust-project",
            trusted: typed.startsWith("y"),
          });
        });
      },
      access: () =>
        createModelAccesses({
          store,
          suppliers: createKeySuppliers(initiativeId, () => extensions),
          env: process.env,
          onChange: () => controller.hear("access", null),
          log: say,
        }),
    });

    await finished;
    clearTimeout(waitingNote);
    answers?.close();
    await controller.stop();
    // Let the last message leave.
    await Bun.sleep(20);
    app.close();
    if (refused) throw (await versionProblem(url)) ?? new Error(refused);
  } finally {
    clearTimeout(waitingNote);
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
    process.off("SIGHUP", onSignal);
  }
}
