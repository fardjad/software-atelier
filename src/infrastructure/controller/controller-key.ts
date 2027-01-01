/**
 * Finds the server of a controller, and the key that it may send there. The file that names the
 * server is in the project, so the server first has to prove that it is yours. A stolen key could
 * otherwise get the token of every role.
 */

import { createHash } from "node:crypto";
import {
  MissingSecretStoreError,
  type SecretStore,
} from "../adapters/secret-store.ts";
import { PUBLIC_KEY_VARIABLE } from "../shared/connection.ts";
import { ownPublicKey } from "../shared/find-connection.ts";
import { findServer } from "../shared/find-server.ts";
import type { Machine } from "../shared/machine.ts";
import { askForKey, keyInfo } from "../shared/program-key.ts";
import { askServer, isOnThisMachine, proven } from "../shared/server.ts";
import type { Timers } from "../shared/timers.ts";

/** Only counts where there is no password store. */
export const CONTROLLER_KEY_VARIABLE = "ATELIER_CONTROLLER_KEY";

export interface ControllerConnection {
  readonly url: string;
  /** Null while the login of the server is off. */
  readonly key: string | null;
}

export function controllerConnection(options: {
  readonly workspaceDir: string;
  /** Instead of the server that the workspace names. */
  readonly url?: string | undefined;
  readonly store: SecretStore;
  readonly machine?: Machine | undefined;
  readonly say: (text: string) => void;
  readonly hasStopped: () => boolean;
  readonly timers?: Timers;
}): () => Promise<ControllerConnection | null> {
  const { workspaceDir, store, say } = options;
  let known: string | null = null;

  const saved = async (name: string): Promise<string | null> => {
    try {
      return await store.get(name);
    } catch (err) {
      if (!(err instanceof MissingSecretStoreError)) throw err;
      return process.env[CONTROLLER_KEY_VARIABLE] || null;
    }
  };
  const save = async (name: string, key: string) => {
    try {
      await store.set(name, key);
    } catch (err) {
      if (!(err instanceof MissingSecretStoreError)) throw err;
      say(
        "This machine has no password store, so the controller asks for a new code each time it starts.",
      );
    }
  };

  return async () => {
    const server = options.url
      ? await askServer(options.url)
      : await findServer(workspaceDir, options.machine?.disk);
    if (!server) return null;
    const found = proven(server);
    const { url, identity } = found;
    if (!isOnThisMachine(url)) {
      throw new Error("The controller runs on the machine of the server.");
    }
    await checkIsYours(url, identity.publicKey, store, options.machine);

    const name = nameInStore(identity.workspace);
    known ??= await saved(name);
    // It can have ended, also while the controller runs.
    if (known && (await keyInfo(found, known))?.kind === "controller") {
      return { url, key: known };
    }
    known = await askForKey(found, "controller", say, {
      hasStopped: options.hasStopped,
      ...(options.timers ? { timers: options.timers } : {}),
    });
    await save(name, known);
    return { url, key: known };
  };
}

/** One for each workspace, and apart from the login of the CLI. */
export const nameInStore = (workspace: string): string =>
  `controller:${createHash("sha256").update(workspace).digest("base64url")}`;

/** Compares with what `serve` saved for your account, which nothing in the project can change. */
async function checkIsYours(
  url: string,
  publicKey: string,
  store: SecretStore,
  machine: Machine | undefined,
): Promise<void> {
  const own = await ownPublicKey(machine);
  const named = process.env[PUBLIC_KEY_VARIABLE] || null;
  const expected = own ?? ((await isMissing(store)) ? named : null);
  if (own && named && named !== own && (await isMissing(store))) {
    throw new Error(
      `${PUBLIC_KEY_VARIABLE} is not the public half that \`atelier serve\` saved for your user. No key was sent.`,
    );
  }
  if (publicKey === expected) return;
  throw new Error(
    expected
      ? `The Atelier server at ${url} is not yours: it has another signing key. No key was sent.`
      : `Atelier cannot tell whether the Atelier server at ${url} is yours. Set ${PUBLIC_KEY_VARIABLE} to the public half of its signing key. No key was sent.`,
  );
}

const isMissing = (store: SecretStore): Promise<boolean> =>
  store.get("check").then(
    () => false,
    (err) => {
      if (err instanceof MissingSecretStoreError) return true;
      throw err;
    },
  );
