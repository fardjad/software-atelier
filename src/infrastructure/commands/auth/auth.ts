/** `atelier auth`: gives this machine a key for a web app, shows it, and ends it. */
import type { CommandArguments } from "../../shared/command-arguments.ts";
import { KEY_VARIABLE } from "../../shared/connection.ts";
import { openLogins, ownPublicKey } from "../../shared/find-connection.ts";
import type { Machine } from "../../shared/machine.ts";
import type { Program } from "../../shared/program.ts";
import { logIn } from "./log-in.ts";
import { logOut } from "./log-out.ts";
import { requestAccess } from "./request-access.ts";
import { whoAmI } from "./who-am-i.ts";

export interface AuthOptions
  extends Pick<CommandArguments, "action" | "args" | "values"> {
  readonly workspaceDir: string;
  readonly machine: Machine | undefined;
  readonly program: Program;
}

export async function runAuth(options: AuthOptions): Promise<void> {
  const { action, args, values, workspaceDir, machine, program } = options;
  const [address, ...others] = args;
  if (action === "whoami") {
    checkNone(action, args);
    return whoAmI({ workspaceDir, machine, format: values.format, program });
  }
  const logins = openLogins(machine);
  if (!logins) {
    throw new Error(
      `Your user has no home folder, so Atelier cannot save a login. Put the key in ${KEY_VARIABLE}.`,
    );
  }
  if (action === "logout") {
    checkNone(action, args);
    return logOut({ workspaceDir, disk: machine?.disk, logins, program });
  }
  if (action === "login") {
    const publicKey = values["public-key"];
    if (!address || others.length > 0 || !publicKey) {
      throw new Error(
        "Usage: atelier auth login <address> --public-key=<text>. The command then asks for the key.",
      );
    }
    return logIn({ address, publicKey, workspaceDir, logins, program });
  }
  if (action === "request" && address !== undefined) {
    throw new Error(
      "`auth request` is for the web app of this workspace on this machine, and takes no address. For one elsewhere, use: atelier auth request-from <address>",
    );
  }
  if (action === "request-from" && (!address || others.length > 0)) {
    throw new Error("Usage: atelier auth request-from <address>");
  }
  return requestAccess({
    address,
    workspaceDir,
    disk: machine?.disk,
    logins,
    ownPublicKey: await ownPublicKey(machine),
    program,
  });
}

function checkNone(action: string, args: readonly string[]): void {
  if (args.length > 0) throw new Error(`Usage: atelier auth ${action}`);
}
