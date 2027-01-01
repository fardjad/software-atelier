import { join } from "node:path";
import type { WorkspaceKey } from "../../model/index.ts";
import {
  SERVER_PATH,
  type ServerStatus,
  serverStatusSchema,
} from "../protocol/server.ts";
import { isSignedBy, newNonce, proofText } from "./server-proof.ts";
import { shellQuote } from "./shell-quote.ts";

/** Names one server everywhere: whose it is, and which workspace it serves. */
export interface ServerIdentity {
  /** The public half of the signing key. All servers of a user have the same one. */
  readonly publicKey: string;
  readonly workspace: WorkspaceKey;
}

export type Server = Omit<ServerStatus, "proof"> & {
  readonly url: string;
  /** What it proved. Without it, no key goes there. */
  readonly identity: ServerIdentity | null;
  /** Set if it tried to prove it, and that failed. */
  readonly proofProblem?: string;
};

/** Your browser is signed in at `localhost`, and has no key at another name of this machine. */
export const shownAddress = (address: string): string =>
  address.replace("//127.0.0.1:", "//localhost:");

/** What answers did not prove that it is your server. Nothing was sent. */
export class UnprovenServerError extends Error {
  override readonly name = "UnprovenServerError";
}

/** One that proved who it is, so a key can go there. */
export type ProvenServer = Server & { readonly identity: ServerIdentity };

export function proven(server: Server): ProvenServer {
  const { identity, proofProblem, url } = server;
  if (identity) return { ...server, identity };
  throw new UnprovenServerError(
    proofProblem ??
      `The Atelier server at ${shownAddress(url)} did not show that it is yours, so nothing was sent. If it is from an earlier version of Atelier, restart it.`,
  );
}

export const DEFAULT_SERVER_PORT = 4173;
export const serverAddressFile = (workspace: string): string =>
  join(workspace, ".local", "server.json");

/** How to reach a server, for those that need one and find none. */
export function serverHelp(workspaceDir: string): readonly string[] {
  return [
    `Start it with: atelier serve --workspace ${shellQuote(workspaceDir)}`,
    "An agent asks the user first, because the server runs with the rights of the user.",
    "If a server from an earlier version of Atelier serves this workspace on port 4173, restart it. Never start a second server for a workspace that has one.",
    "If it runs already, a sandbox may block the connection. Add a rule that lets `atelier` through the sandbox, and run each command on its own.",
  ];
}

/** Asks a server who it is. Null if nothing answers there as a server does. */
export async function askServer(address: string): Promise<Server | null> {
  try {
    const nonce = newNonce();
    const url = new URL(SERVER_PATH, address);
    url.search = new URLSearchParams({ nonce, address }).toString();
    const response = await fetch(url, {
      redirect: "error",
      signal: AbortSignal.timeout(isOnThisMachine(address) ? 1000 : 10_000),
      ...directly(address),
    });
    if (!response.ok) return null;
    const { proof, ...status } = serverStatusSchema.parse(
      await response.json(),
    );
    return { url: address, ...status, ...checkProof(address, nonce, proof) };
  } catch {
    return null;
  }
}

/** Only there, a key can go over a connection without encryption. */
export function isOnThisMachine(address: string): boolean {
  const { protocol, hostname } = new URL(address);
  return (
    protocol === "http:" &&
    ["127.0.0.1", "localhost", "[::1]"].includes(hostname)
  );
}

/** A server on this machine is reached directly, whatever HTTP_PROXY says. */
export const directly = (address: string): { readonly proxy?: false } =>
  isOnThisMachine(address) ? { proxy: false } : {};

function checkProof(
  address: string,
  nonce: string,
  proof: ServerStatus["proof"],
): Pick<Server, "identity" | "proofProblem"> {
  // It is an earlier version, or no server of yours at all.
  if (!proof) return { identity: null };
  const { publicKey, workspace, signature } = proof;
  const text = proofText({ nonce, address: proof.address, workspace });
  if (!isSignedBy(publicKey, text, signature)) {
    return {
      identity: null,
      proofProblem: `What answers at ${address} is not the Atelier server that it says it is.`,
    };
  }
  if (proof.address !== address) {
    return {
      identity: null,
      proofProblem: `The Atelier server at ${address} says that it is at ${proof.address}. If you use an SSH tunnel, give it the same port on both ends.`,
    };
  }
  return { identity: { publicKey, workspace } };
}
