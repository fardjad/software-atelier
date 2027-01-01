/** `atelier auth whoami`: whose key the commands in this folder use, and what it may do. */
import {
  type Connection,
  KEY_VARIABLE,
  LoginNeededError,
} from "../../shared/connection.ts";
import { connectionFinder } from "../../shared/find-connection.ts";
import type { Machine } from "../../shared/machine.ts";
import type { Program } from "../../shared/program.ts";
import { keyInfo } from "../../shared/program-key.ts";
import { proven, shownAddress } from "../../shared/server.ts";

export async function whoAmI(options: {
  readonly workspaceDir: string;
  readonly machine: Machine | undefined;
  readonly format: string | undefined;
  readonly program: Program;
}): Promise<void> {
  const { workspaceDir, machine, format, program } = options;
  const connection = await connectionFinder(
    workspaceDir,
    machine,
    program.env,
  )();
  if (!connection.server) {
    throw new Error(
      [
        `Cannot connect to the Atelier server for ${workspaceDir}.`,
        ...connection.help,
      ].join("\n"),
    );
  }
  const { key, keyFrom } = connection satisfies Connection;
  const server = proven(connection.server);
  const info = key ? await keyInfo(server, key) : null;
  if (!info) throw new LoginNeededError(connection);
  if (format === "json") {
    const shown = { ...info, server: server.url, workspace: server.workspace };
    program.out(`${JSON.stringify(shown)}\n`);
    return;
  }
  program.out(
    `${[
      `${info.person}, with the key "${info.name}" (${info.id})${keyFrom === "variable" ? ` from ${KEY_VARIABLE}` : ""}`,
      `Server: ${shownAddress(server.url)} (${server.workspace})`,
      `Permissions: ${info.permissions.join(", ") || "none"}`,
      `Initiatives: ${info.initiatives ? info.initiatives.join(", ") || "none" : "all"}`,
      `Ends: ${info.expiresAt.slice(0, 10)}`,
    ].join("\n")}\n`,
  );
}
