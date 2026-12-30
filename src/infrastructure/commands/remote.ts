/** Sends a command to the web app of its workspace, and prints what that answers. */
import {
  COMMAND_PATH,
  type CommandResponse,
  commandResponseSchema,
} from "../protocol/commands.ts";
import {
  captureAtelierCode,
  compareWebAppCode,
} from "../shared/code-version.ts";
import type { OptionPlace } from "../shared/command-arguments.ts";
import { serveCommand } from "../shared/shell-quote.ts";
import type { WebApp } from "../shared/web-app.ts";

/** The session of a web app that this command can use. Otherwise it says why it cannot. */
export function usableSession(webApp: WebApp): string {
  const session = webApp.commandSession;
  if (session === undefined) {
    throw new Error(
      `The web app for this workspace runs an earlier version of Atelier. Nothing was changed. Restart it with: ${serveCommand(webApp.workspace)}`,
    );
  }
  const compatibility = compareWebAppCode(
    webApp.code,
    captureAtelierCode(),
    webApp.workspace,
  );
  if (compatibility.older) {
    throw new Error(`Nothing was changed. ${compatibility.message}`);
  }
  return session;
}

export async function runRemoteCommand(
  webApp: WebApp,
  argv: readonly string[],
  workspaceFlag: string | undefined,
  json?: OptionPlace,
): Promise<void> {
  const session = usableSession(webApp);
  const body = JSON.stringify({
    session,
    argv: await withFileContent(argv, json),
    workspace: workspaceFlag ?? process.env.ATELIER_WORKSPACE ?? ".atelier",
  });

  let result: CommandResponse;
  try {
    const response = await fetch(new URL(COMMAND_PATH, webApp.url), {
      method: "POST",
      redirect: "error",
      // The web app is on this machine, whatever HTTP_PROXY says.
      proxy: false,
      // An operation can take long, and giving up would not stop it.
      timeout: false,
      headers: { "Content-Type": "application/json" },
      body,
    });
    result = commandResponseSchema.parse(await response.json());
  } catch {
    throw new Error(
      "The connection to the web app broke during the command. Atelier does not know whether it saved the change. Read the affected pages, records, or signals before you try again.",
    );
  }
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.error !== undefined) throw new Error(result.error);
  if (result.failed) process.exitCode = 1;
}

/**
 * Puts the content of a file that `--json` names in its place. The web app reads no path that
 * it gets, and a relative one means the folder of the command.
 */
async function withFileContent(
  argv: readonly string[],
  json: OptionPlace | undefined,
): Promise<readonly string[]> {
  const value = json?.value;
  if (!value || /^\s*[[{]/.test(value)) return argv;
  const file = Bun.file(value);
  if (!(await file.exists())) {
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
    `--json=${await file.text()}`,
  );
  return forwarded;
}
