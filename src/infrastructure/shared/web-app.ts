import { realpath } from "node:fs/promises";
import { join } from "node:path";
import {
  WEB_APP_PATH,
  type WebAppStatus,
  webAppAddressSchema,
  webAppStatusSchema,
} from "../protocol/web-app.ts";
import { shellQuote } from "./shell-quote.ts";

export type WebApp = { readonly url: string } & WebAppStatus;

export const DEFAULT_WEB_APP_PORT = 4173;
export const webAppAddressFile = (workspace: string): string =>
  join(workspace, ".local", "web-app.json");

/** How to reach a web app, for those that need one and find none. */
export function webAppHelp(workspaceDir: string): readonly string[] {
  return [
    `Start it with: atelier serve --workspace ${shellQuote(workspaceDir)}`,
    "If a web app from an earlier version of Atelier serves this workspace on port 4173, restart it. Never start a second web app for a workspace that has one.",
    "If it runs already, a sandbox may block the connection. Add a rule that lets `atelier` through the sandbox, and run each command on its own.",
  ];
}

/** An address is only a hint: the web app must confirm which workspace it serves. */
export async function findWebApp(workspace: string): Promise<WebApp | null> {
  try {
    const folder = await realpath(workspace);
    const { url } = webAppAddressSchema.parse(
      await Bun.file(webAppAddressFile(folder)).json(),
    );
    const origin = new URL(url);
    if (
      !["127.0.0.1", "localhost"].includes(origin.hostname) ||
      origin.protocol !== "http:" ||
      origin.origin !== url
    )
      return null;
    const response = await fetch(new URL(WEB_APP_PATH, origin), {
      redirect: "error",
      proxy: false,
      signal: AbortSignal.timeout(1000),
    });
    if (!response.ok) return null;
    const status = webAppStatusSchema.parse(await response.json());
    return status.workspace === folder ? { url, ...status } : null;
  } catch {
    // The address is absent, no longer answers, or cannot be verified.
    return null;
  }
}
