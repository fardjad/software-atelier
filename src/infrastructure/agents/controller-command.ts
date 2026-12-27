/** `atelier controller`: runs the agents of one initiative in this terminal. */
import { linkToApp } from "./app-link.ts";
import { createController } from "./controller.ts";
import { createStartInstance } from "./instance-process.ts";
import { createKeySuppliers, type KeyExtension } from "./key-suppliers.ts";
import { createModelAccesses } from "./model-access.ts";
import type { ControllerSetup } from "./protocol.ts";
import { systemSecretStore } from "./secret-store.ts";

const say = (text: string) => console.log(`[atelier] ${text}`);

/** Returns when the controller has stopped. */
export async function runController(options: {
  readonly initiativeId: string;
  readonly url: string;
}): Promise<void> {
  const { initiativeId, url } = options;
  const store = systemSecretStore();
  let extensions: readonly KeyExtension[] = [];
  let refused: string | undefined;
  let finish = () => {};
  const finished = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const waitingNote = setTimeout(
    () =>
      say(`Waiting for the web app at ${url}. Start it with atelier serve.`),
    1000,
  );
  const app = linkToApp({
    url,
    initiativeId,
    controllerId: crypto.randomUUID(),
    hear: (name, data) => {
      if (name === "setup")
        extensions = (data as ControllerSetup).keyExtensions;
      controller.hear(name, data);
    },
    onConnection: (connected) => {
      clearTimeout(waitingNote);
      say(
        connected
          ? `Connected to ${url}. Press Ctrl+C to stop.`
          : "The web app is away. The agents continue for now, and pause before their tasks could go to others.",
      );
      controller.onConnection(connected);
    },
    onRefused: (reason) => {
      refused = reason;
      finish();
    },
  });
  const controller = createController({
    app,
    startInstance: createStartInstance(),
    log: say,
    access: () =>
      createModelAccesses({
        initiativeId,
        store,
        suppliers: createKeySuppliers(initiativeId, () => extensions),
        env: process.env,
        onChange: () => controller.hear("access", null),
        log: say,
      }),
  });

  let asked = false;
  const onSignal = () => {
    if (asked) process.exit(130);
    asked = true;
    say("Stopping. Press Ctrl+C again to stop without waiting.");
    finish();
  };
  process.on("SIGINT", onSignal);
  process.on("SIGTERM", onSignal);
  process.on("SIGHUP", onSignal);

  await finished;
  clearTimeout(waitingNote);
  await controller.stop();
  // Let the last message leave.
  await Bun.sleep(20);
  app.close();
  if (refused) throw new Error(refused);
}
