/** Finds the web app that a command is for, and the key that it may send there. */

import { accountConfigFolder } from "../adapters/access/config-folder.ts";
import { Logins, type SavedLogin } from "../adapters/access/logins.ts";
import { RegistryFile } from "../adapters/access/registry-file.ts";
import { isInTerminal, systemSecretStore } from "../adapters/secret-store.ts";
import {
  ADDRESS_VARIABLE,
  type Connection,
  type FindConnection,
  KEY_VARIABLE,
  type NoConnection,
  PUBLIC_KEY_VARIABLE,
} from "./connection.ts";
import { findWebApp } from "./find-web-app.ts";
import type { Account } from "./machine.ts";
import type { Program } from "./program.ts";
import {
  askWebApp,
  isOnThisMachine,
  proven,
  type WebApp,
  type WebAppIdentity,
  webAppHelp,
} from "./web-app.ts";

/** Null if the user has no account, as in some containers. Then a key comes from a variable. */
export function openLogins(machine?: Account): Logins | null {
  const folder = machine?.configFolder ?? accountConfigFolder();
  return folder
    ? new Logins(
        folder,
        () =>
          machine?.secrets ?? systemSecretStore({ inTerminal: isInTerminal() }),
        machine?.disk,
      )
    : null;
}

/** The public half of the signing key that the web apps of this user have. `serve` saves it. */
export async function ownPublicKey(machine?: Account): Promise<string | null> {
  const folder = machine?.configFolder ?? accountConfigFolder();
  if (!folder) return null;
  return (
    (await new RegistryFile(folder, machine?.disk).read()).signingKey
      ?.publicKey ?? null
  );
}

/** The address without a path. Only a web app on this machine can do without encryption. */
export function checkAddress(text: string): string {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new Error(
      `"${text}" is no address. Give one such as https://atelier.example.com or http://localhost:4173.`,
    );
  }
  if (url.protocol !== "https:" && !isOnThisMachine(url.origin)) {
    throw new Error(
      `A key goes only to https, or to a web app on this machine, and ${url.origin} is neither.`,
    );
  }
  return url.origin;
}

export function connectionFinder(
  workspaceDir: string,
  machine?: Account,
  env: Program["env"] = process.env,
): FindConnection {
  const logins = openLogins(machine);
  return async () => {
    const fromVariable = env[KEY_VARIABLE];
    if (fromVariable) {
      return withVariable(fromVariable, workspaceDir, machine, env);
    }
    const local = await findWebApp(workspaceDir, machine?.disk);
    if (local) {
      if (local.proofProblem) throw new Error(local.proofProblem);
      const login = local.identity && (await logins?.find(local.identity));
      return withLogin(local, login ?? null, logins, workspaceDir);
    }
    const login = await logins?.ofFolder(workspaceDir);
    if (!login) return { webApp: null, help: webAppHelp(workspaceDir) };
    const { address } = login;
    const webApp = await askWebApp(address);
    if (!webApp) return noAnswer(address);
    checkIdentity(webApp, login);
    return withLogin(webApp, login, logins, workspaceDir);
  };
}

const noAnswer = (address: string): NoConnection => ({
  webApp: null,
  isElsewhere: true,
  help: [
    `The web app at ${address} does not answer. Start it, or wait until it is back.`,
    "If it runs already, a sandbox may block the connection. Add a rule that lets `atelier` through the sandbox, and run each command on its own.",
  ],
});

async function withLogin(
  webApp: WebApp,
  login: SavedLogin | null,
  logins: Logins | null,
  workspaceDir: string,
): Promise<Connection> {
  const key = (login && (await logins?.keyOf(login))) ?? null;
  return { webApp, key, keyFrom: key ? "login" : null, workspaceDir };
}

async function withVariable(
  key: string,
  workspaceDir: string,
  machine: Account | undefined,
  env: Program["env"],
): Promise<Connection | NoConnection> {
  const named = env[ADDRESS_VARIABLE];
  const address = named ? checkAddress(named) : null;
  const webApp = address
    ? await askWebApp(address)
    : await findWebApp(workspaceDir, machine?.disk);
  if (!webApp) {
    return address
      ? noAnswer(address)
      : { webApp: null, help: webAppHelp(workspaceDir) };
  }
  // It gets nothing, and its version can say why.
  if (!webApp.identity && !webApp.proofProblem) {
    return { webApp, key: null, keyFrom: "variable", workspaceDir };
  }
  const publicKey =
    env[PUBLIC_KEY_VARIABLE] ||
    (isOnThisMachine(webApp.url) ? await ownPublicKey(machine) : null);
  if (!publicKey) {
    // `https` proves only the address, and that can come from somebody else than the key.
    throw new Error(
      `Set ${PUBLIC_KEY_VARIABLE} to the public half of the signing key, which you got with the key. Without it, Atelier cannot tell whether ${webApp.url} is your web app.`,
    );
  }
  checkPublicKey(webApp, publicKey);
  return { webApp, key, keyFrom: "variable", workspaceDir };
}

export function checkPublicKey(webApp: WebApp, publicKey: string): void {
  if (proven(webApp).identity.publicKey !== publicKey) {
    throw new Error(
      `The web app at ${webApp.url} does not have the signing key that your key is from. No key was sent.`,
    );
  }
}

/** Throws unless this is the web app that a login is for. */
export function checkIdentity(webApp: WebApp, login: WebAppIdentity): void {
  const { identity } = proven(webApp);
  if (
    identity.publicKey !== login.publicKey ||
    identity.workspace !== login.workspace
  ) {
    throw new Error(
      `The web app at ${webApp.url} is not the one that this folder signed in to. No key was sent. Sign in again with \`atelier auth request-from ${webApp.url}\`.`,
    );
  }
}
