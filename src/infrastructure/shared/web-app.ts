import { realpath } from "node:fs/promises";
import { join } from "node:path";
import {
  WEB_APP_PATH,
  type WebAppStatus,
  webAppAddressSchema,
  webAppStatusSchema,
} from "../protocol/web-app.ts";

export type WebApp = { readonly url: string } & WebAppStatus;

export const DEFAULT_WEB_APP_PORT = 4173;
export const webAppAddressFile = (workspace: string): string =>
  join(workspace, ".local", "web-app.json");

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
