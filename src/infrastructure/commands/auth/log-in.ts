/** `atelier auth login`: saves a key that you made in the browser. */
import type { Logins } from "../../adapters/access/logins.ts";
import { checkAddress } from "../../shared/find-connection.ts";
import type { Program } from "../../shared/program.ts";
import { keyInfo } from "../../shared/program-key.ts";
import { askServer, proven } from "../../shared/server.ts";
import { saveLogin } from "./save-login.ts";

export async function logIn(options: {
  readonly address: string;
  readonly publicKey: string;
  readonly logins: Logins;
  readonly workspaceDir: string;
  readonly program: Program;
}): Promise<void> {
  const { publicKey, logins, workspaceDir, program } = options;
  const address = checkAddress(options.address);
  const found = await askServer(address);
  if (!found) throw new Error(`No Atelier server answers at ${address}.`);
  const server = proven(found);
  if (server.identity.publicKey !== publicKey) {
    throw new Error(
      `The Atelier server at ${address} does not have this public key, so it is not the one that made your key. Copy both again.`,
    );
  }
  await logins.check();
  // The key is no argument, because those are in the history of the shell and in lists of processes.
  const key = (
    await program.readSecret("Paste the key (it stays hidden): ")
  ).trim();
  if (!key) throw new Error("There was no key. Nothing was saved.");
  const info = await keyInfo(server, key);
  if (!info) {
    throw new Error(
      "This key does not work for this server. Nothing was saved.",
    );
  }
  if (info.kind !== "cli") {
    throw new Error(
      "This is no key for the command line. All agents on this machine use the login, so make a key of that kind in the browser. Nothing was saved.",
    );
  }
  program.out(
    `${await saveLogin({ server, key, info, logins, workspaceDir })}\n`,
  );
}
