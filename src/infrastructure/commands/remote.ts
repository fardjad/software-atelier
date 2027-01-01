/** Sends a command to the server of its workspace, and prints what that answers. */

import { resolve } from "node:path";
import type { Disk } from "../adapters/persistence/disk.ts";
import {
  COMMAND_PATH,
  type CommandResponse,
  commandResponseSchema,
  TASK_VARIABLE,
} from "../protocol/commands.ts";
import {
  captureAtelierCode,
  compareServerCode,
} from "../shared/code-version.ts";
import type { OptionPlace } from "../shared/command-arguments.ts";
import { askWith, type Connection, isRefusal } from "../shared/connection.ts";
import type { Program } from "../shared/program.ts";
import type { Server } from "../shared/server.ts";
import { serveCommand } from "../shared/shell-quote.ts";

/** The session of a server that this command can use. Otherwise it says why it cannot. */
export function usableSession(server: Server): string {
  const session = server.commandSession;
  if (session === undefined) {
    throw new Error(
      `The Atelier server for this workspace runs an earlier version. Nothing was changed. Restart it with: ${serveCommand(server.workspace)}`,
    );
  }
  const compatibility = compareServerCode(
    server.code,
    captureAtelierCode(),
    server.workspace,
  );
  if (compatibility.older) {
    throw new Error(`Nothing was changed. ${compatibility.message}`);
  }
  return session;
}

export async function runRemoteCommand(
  connection: Connection,
  argv: readonly string[],
  workspaceFlag: string | undefined,
  json: OptionPlace | undefined,
  program: Program,
  disk: Disk,
): Promise<void> {
  const session = usableSession(connection.server);
  const tasks = program.env[TASK_VARIABLE]?.split(",").filter(Boolean);
  const body = {
    session,
    argv: await withFileContent(argv, json, program.folder, disk),
    ...(tasks?.length ? { tasks } : {}),
    workspace: workspaceFlag ?? program.env.ATELIER_WORKSPACE ?? ".atelier",
  };

  let result: CommandResponse;
  try {
    const response = await askWith(connection, COMMAND_PATH, { body });
    result = commandResponseSchema.parse(await response.json());
  } catch (err) {
    if (isRefusal(err)) throw err;
    throw new Error(
      "The connection to the Atelier server broke during the command. Atelier does not know whether it saved the change. Read the affected pages, records, or signals before you try again.",
    );
  }
  if (result.stdout) program.out(result.stdout);
  if (result.stderr) program.err(result.stderr);
  if (result.error !== undefined) throw new Error(result.error);
  if (result.failed) program.fail();
}

/**
 * Puts the content of a file that `--json` names in its place. The server reads no path that
 * it gets, and a relative one means the folder of the command.
 */
async function withFileContent(
  argv: readonly string[],
  json: OptionPlace | undefined,
  folder: string,
  disk: Disk,
): Promise<readonly string[]> {
  const value = json?.value;
  if (!value || /^\s*[[{]/.test(value)) return argv;
  const file = resolve(folder, value);
  if (disk.kind(file) === null) {
    // JSON such as `null` or a string starts with no bracket.
    try {
      JSON.parse(value);
      return argv;
    } catch {
      throw new Error(
        `Nothing was changed. There is no file "${value}" for --json. Give the path of a file, or the JSON itself.`,
      );
    }
  }
  const forwarded = [...argv];
  // The place counts the arguments after the command.
  forwarded.splice(
    json.index + 1,
    json.inlineValue ? 1 : 2,
    `--json=${await disk.read(file)}`,
  );
  return forwarded;
}
