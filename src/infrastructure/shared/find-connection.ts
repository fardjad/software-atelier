/** Finds the server that a command is for, and the key that it may send there. */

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
import { findServer } from "./find-server.ts";
import type { Account } from "./machine.ts";
import type { Program } from "./program.ts";
import {
  askServer,
  isOnThisMachine,
  proven,
  type Server,
  type ServerIdentity,
  serverHelp,
} from "./server.ts";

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

/** The public half of the signing key that the servers of this user have. `serve` saves it. */
export async function ownPublicKey(machine?: Account): Promise<string | null> {
  const folder = machine?.configFolder ?? accountConfigFolder();
  if (!folder) return null;
  return (
    (await new RegistryFile(folder, machine?.disk).read()).signingKey
      ?.publicKey ?? null
  );
}

/** The address without a path. Only a server on this machine can do without encryption. */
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
      `A key goes only to https, or to a server on this machine, and ${url.origin} is neither.`,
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
    const local = await findServer(workspaceDir, machine?.disk);
    if (local) {
      if (local.proofProblem) throw new Error(local.proofProblem);
      const login = local.identity && (await logins?.find(local.identity));
      return withLogin(local, login ?? null, logins, workspaceDir);
    }
    const login = await logins?.ofFolder(workspaceDir);
    if (!login) return { server: null, help: serverHelp(workspaceDir) };
    const { address } = login;
    const server = await askServer(address);
    if (!server) return noAnswer(address);
    checkIdentity(server, login);
    return withLogin(server, login, logins, workspaceDir);
  };
}

const noAnswer = (address: string): NoConnection => ({
  server: null,
  isElsewhere: true,
  help: [
    `The Atelier server at ${address} does not answer. Start it, or wait until it is back.`,
    "If it runs already, a sandbox may block the connection. Add a rule that lets `atelier` through the sandbox, and run each command on its own.",
  ],
});

async function withLogin(
  server: Server,
  login: SavedLogin | null,
  logins: Logins | null,
  workspaceDir: string,
): Promise<Connection> {
  const key = (login && (await logins?.keyOf(login))) ?? null;
  return { server, key, keyFrom: key ? "login" : null, workspaceDir };
}

async function withVariable(
  key: string,
  workspaceDir: string,
  machine: Account | undefined,
  env: Program["env"],
): Promise<Connection | NoConnection> {
  const named = env[ADDRESS_VARIABLE];
  const address = named ? checkAddress(named) : null;
  const server = address
    ? await askServer(address)
    : await findServer(workspaceDir, machine?.disk);
  if (!server) {
    return address
      ? noAnswer(address)
      : { server: null, help: serverHelp(workspaceDir) };
  }
  // It gets nothing, and its version can say why.
  if (!server.identity && !server.proofProblem) {
    return { server, key: null, keyFrom: "variable", workspaceDir };
  }
  const publicKey =
    env[PUBLIC_KEY_VARIABLE] ||
    (isOnThisMachine(server.url) ? await ownPublicKey(machine) : null);
  if (!publicKey) {
    // `https` proves only the address, and that can come from somebody else than the key.
    throw new Error(
      `Set ${PUBLIC_KEY_VARIABLE} to the public half of the signing key, which you got with the key. Without it, Atelier cannot tell whether ${server.url} is your Atelier server.`,
    );
  }
  checkPublicKey(server, publicKey);
  return { server, key, keyFrom: "variable", workspaceDir };
}

export function checkPublicKey(server: Server, publicKey: string): void {
  if (proven(server).identity.publicKey !== publicKey) {
    throw new Error(
      `The Atelier server at ${server.url} does not have the signing key that your key is from. No key was sent.`,
    );
  }
}

/** Throws unless this is the server that a login is for. */
export function checkIdentity(server: Server, login: ServerIdentity): void {
  const { identity } = proven(server);
  if (
    identity.publicKey !== login.publicKey ||
    identity.workspace !== login.workspace
  ) {
    throw new Error(
      `The Atelier server at ${server.url} is not the one that this folder signed in to. No key was sent. Sign in again with \`atelier auth request-from ${server.url}\`.`,
    );
  }
}
