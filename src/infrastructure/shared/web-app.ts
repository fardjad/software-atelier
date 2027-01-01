import { realpath } from "node:fs/promises";
import { join } from "node:path";
import type { WorkspaceKey } from "../../model/index.ts";
import {
  WEB_APP_PATH,
  type WebAppStatus,
  webAppAddressSchema,
  webAppStatusSchema,
} from "../protocol/web-app.ts";
import { shellQuote } from "./shell-quote.ts";
import { isSignedBy, newNonce, proofText } from "./web-app-proof.ts";

/** Names one web app everywhere: whose it is, and which workspace it serves. */
export interface WebAppIdentity {
  /** The public half of the signing key. All web apps of a user have the same one. */
  readonly publicKey: string;
  readonly workspace: WorkspaceKey;
}

export type WebApp = Omit<WebAppStatus, "proof"> & {
  readonly url: string;
  /** What it proved. Without it, no key goes there. */
  readonly identity: WebAppIdentity | null;
  /** Set if it tried to prove it, and that failed. */
  readonly proofProblem?: string;
};

/** Your browser is signed in at `localhost`, and has no key at another name of this machine. */
export const shownAddress = (address: string): string =>
  address.replace("//127.0.0.1:", "//localhost:");

/** What answers did not prove that it is your web app. Nothing was sent. */
export class UnprovenWebAppError extends Error {
  override readonly name = "UnprovenWebAppError";
}

/** One that proved who it is, so a key can go there. */
export type ProvenWebApp = WebApp & { readonly identity: WebAppIdentity };

export function proven(webApp: WebApp): ProvenWebApp {
  const { identity, proofProblem, url } = webApp;
  if (identity) return { ...webApp, identity };
  throw new UnprovenWebAppError(
    proofProblem ??
      `The web app at ${shownAddress(url)} did not show that it is yours, so nothing was sent. If it is from an earlier version of Atelier, restart it.`,
  );
}

export const DEFAULT_WEB_APP_PORT = 4173;
export const webAppAddressFile = (workspace: string): string =>
  join(workspace, ".local", "web-app.json");

/** How to reach a web app, for those that need one and find none. */
export function webAppHelp(workspaceDir: string): readonly string[] {
  return [
    `Start it with: atelier serve --workspace ${shellQuote(workspaceDir)}`,
    "An agent asks the user first, because the web app runs with the rights of the user.",
    "If a web app from an earlier version of Atelier serves this workspace on port 4173, restart it. Never start a second web app for a workspace that has one.",
    "If it runs already, a sandbox may block the connection. Add a rule that lets `atelier` through the sandbox, and run each command on its own.",
  ];
}

/** Asks a web app who it is. Null if nothing answers there as a web app does. */
export async function askWebApp(address: string): Promise<WebApp | null> {
  try {
    const nonce = newNonce();
    const url = new URL(WEB_APP_PATH, address);
    url.search = new URLSearchParams({ nonce, address }).toString();
    const response = await fetch(url, {
      redirect: "error",
      signal: AbortSignal.timeout(isOnThisMachine(address) ? 1000 : 10_000),
      ...directly(address),
    });
    if (!response.ok) return null;
    const { proof, ...status } = webAppStatusSchema.parse(
      await response.json(),
    );
    return { url: address, ...status, ...checkProof(address, nonce, proof) };
  } catch {
    return null;
  }
}

/** An address is only a hint: the web app must confirm which workspace it serves. */
export async function findWebApp(workspace: string): Promise<WebApp | null> {
  try {
    const folder = await realpath(workspace);
    const { url } = webAppAddressSchema.parse(
      await Bun.file(webAppAddressFile(folder)).json(),
    );
    if (!isOnThisMachine(url) || new URL(url).origin !== url) return null;
    const webApp = await askWebApp(url);
    return webApp?.workspace === folder ? webApp : null;
  } catch {
    // The address is absent, or cannot be read.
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

/** A web app on this machine is reached directly, whatever HTTP_PROXY says. */
export const directly = (address: string): { readonly proxy?: false } =>
  isOnThisMachine(address) ? { proxy: false } : {};

function checkProof(
  address: string,
  nonce: string,
  proof: WebAppStatus["proof"],
): Pick<WebApp, "identity" | "proofProblem"> {
  // It is an earlier version, or no web app of yours at all.
  if (!proof) return { identity: null };
  const { publicKey, workspace, signature } = proof;
  const text = proofText({ nonce, address: proof.address, workspace });
  if (!isSignedBy(publicKey, text, signature)) {
    return {
      identity: null,
      proofProblem: `What answers at ${address} is not the web app that it says it is.`,
    };
  }
  if (proof.address !== address) {
    return {
      identity: null,
      proofProblem: `The web app at ${address} says that it is at ${proof.address}. If you use an SSH tunnel, give it the same port on both ends.`,
    };
  }
  return { identity: { publicKey, workspace } };
}
