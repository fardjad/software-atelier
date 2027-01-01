/** `atelier auth whoami`: whose key the commands in this folder use, and what it may do. */
import {
  type Connection,
  KEY_VARIABLE,
  LoginNeededError,
} from "../../shared/connection.ts";
import { connectionFinder } from "../../shared/find-connection.ts";
import type { Machine } from "../../shared/machine.ts";
import { keyInfo } from "../../shared/program-key.ts";
import { proven, shownAddress } from "../../shared/web-app.ts";

export async function whoAmI(options: {
  readonly workspaceDir: string;
  readonly machine: Machine | undefined;
  readonly format: string | undefined;
}): Promise<void> {
  const { workspaceDir, machine, format } = options;
  const connection = await connectionFinder(workspaceDir, machine)();
  if (!connection.webApp) {
    throw new Error(
      [
        `Cannot connect to the web app for ${workspaceDir}.`,
        ...connection.help,
      ].join("\n"),
    );
  }
  const { key, keyFrom } = connection satisfies Connection;
  const webApp = proven(connection.webApp);
  const info = key ? await keyInfo(webApp, key) : null;
  if (!info) throw new LoginNeededError(connection);
  if (format === "json") {
    console.log(
      JSON.stringify({
        ...info,
        webApp: webApp.url,
        workspace: webApp.workspace,
      }),
    );
    return;
  }
  console.log(
    [
      `${info.person}, with the key "${info.name}" (${info.id})${keyFrom === "variable" ? ` from ${KEY_VARIABLE}` : ""}`,
      `Web app: ${shownAddress(webApp.url)} (${webApp.workspace})`,
      `Permissions: ${info.permissions.join(", ") || "none"}`,
      `Initiatives: ${info.initiatives ? info.initiatives.join(", ") || "none" : "all"}`,
      `Ends: ${info.expiresAt.slice(0, 10)}`,
    ].join("\n"),
  );
}
