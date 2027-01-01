/**
 * `atelier auth request` and `auth request-from`: prints a code, and waits until a person types it
 * in the browser. An agent can run them, because it sees neither a link nor a key.
 */

import type { Logins } from "../../adapters/access/logins.ts";
import type { Disk } from "../../adapters/persistence/disk.ts";
import { checkAddress } from "../../shared/find-connection.ts";
import { findServer } from "../../shared/find-server.ts";
import type { Program } from "../../shared/program.ts";
import { askForKey, endKey, keyInfo } from "../../shared/program-key.ts";
import {
  askServer,
  isOnThisMachine,
  type ProvenServer,
  proven,
  serverHelp,
  shownAddress,
} from "../../shared/server.ts";
import { saveLogin } from "./save-login.ts";

export async function requestAccess(options: {
  /** Of a server that is not the one of this folder. */
  readonly address: string | undefined;
  readonly workspaceDir: string;
  readonly disk: Disk | undefined;
  readonly logins: Logins;
  readonly ownPublicKey: string | null;
  readonly program: Program;
}): Promise<void> {
  const { workspaceDir, logins, program } = options;
  const say = (text: string) => program.out(`${text}\n`);
  const server = await provenServer(options);
  // It fails now if the password store does not open, and not after somebody allowed the key.
  await logins.check();

  const saved = await logins.find(server.identity);
  const savedKey = saved && (await logins.keyOf(saved));
  const known = savedKey ? await keyInfo(server, savedKey) : null;
  if (known) {
    await logins.link(workspaceDir, server.identity);
    say(
      `This machine is signed in to ${shownAddress(server.url)} already, as ${known.person}.`,
    );
    return;
  }

  const key = await askForKey(server, "cli", say, { timers: program.timers });
  try {
    const info = await keyInfo(server, key);
    if (!info) throw new Error("The new key ended already. Ask again.");
    say(await saveLogin({ server, key, info, logins, workspaceDir }));
  } catch (err) {
    // Nobody has the key now, so it should not go on working.
    await endKey(server, key).catch(() => {});
    throw err;
  }
}

/** The server, after it showed that it is the one that the user means. */
async function provenServer(options: {
  readonly address: string | undefined;
  readonly workspaceDir: string;
  readonly disk: Disk | undefined;
  readonly ownPublicKey: string | null;
}): Promise<ProvenServer> {
  const { workspaceDir, ownPublicKey } = options;
  const address =
    options.address === undefined ? undefined : checkAddress(options.address);
  const server = address
    ? await askServer(address)
    : await findServer(workspaceDir, options.disk);
  if (!server) {
    throw new Error(
      address
        ? `No Atelier server answers at ${address}.`
        : [
            `Cannot connect to the Atelier server for ${workspaceDir}.`,
            ...serverHelp(workspaceDir),
            "For a server elsewhere, use: atelier auth request-from <address>",
          ].join("\n"),
    );
  }
  const found = proven(server);
  const { identity, url } = found;
  // With https, the certificate proves the address.
  if (isOnThisMachine(url) && identity.publicKey !== ownPublicKey) {
    throw new Error(
      `The Atelier server at ${url} is not one of your user on this machine. If you reach it through a tunnel, make a key there in the browser and use: atelier auth login ${url} --public-key=<text>`,
    );
  }
  return found;
}
