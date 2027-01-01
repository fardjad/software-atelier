/**
 * `atelier auth request` and `auth request-from`: prints a code, and waits until a person types it
 * in the browser. An agent can run them, because it sees neither a link nor a key.
 */

import type { Logins } from "../../adapters/access/logins.ts";
import type { Disk } from "../../adapters/persistence/disk.ts";
import { checkAddress } from "../../shared/find-connection.ts";
import { findWebApp } from "../../shared/find-web-app.ts";
import type { Program } from "../../shared/program.ts";
import { askForKey, endKey, keyInfo } from "../../shared/program-key.ts";
import {
  askWebApp,
  isOnThisMachine,
  type ProvenWebApp,
  proven,
  shownAddress,
  webAppHelp,
} from "../../shared/web-app.ts";
import { saveLogin } from "./save-login.ts";

export async function requestAccess(options: {
  /** Of a web app that is not the one of this folder. */
  readonly address: string | undefined;
  readonly workspaceDir: string;
  readonly disk: Disk | undefined;
  readonly logins: Logins;
  readonly ownPublicKey: string | null;
  readonly program: Program;
}): Promise<void> {
  const { workspaceDir, logins, program } = options;
  const say = (text: string) => program.out(`${text}\n`);
  const webApp = await provenWebApp(options);
  // It fails now if the password store does not open, and not after somebody allowed the key.
  await logins.check();

  const saved = await logins.find(webApp.identity);
  const savedKey = saved && (await logins.keyOf(saved));
  const known = savedKey ? await keyInfo(webApp, savedKey) : null;
  if (known) {
    await logins.link(workspaceDir, webApp.identity);
    say(
      `This machine is signed in to ${shownAddress(webApp.url)} already, as ${known.person}.`,
    );
    return;
  }

  const key = await askForKey(webApp, "cli", say, { timers: program.timers });
  try {
    const info = await keyInfo(webApp, key);
    if (!info) throw new Error("The new key ended already. Ask again.");
    say(await saveLogin({ webApp, key, info, logins, workspaceDir }));
  } catch (err) {
    // Nobody has the key now, so it should not go on working.
    await endKey(webApp, key).catch(() => {});
    throw err;
  }
}

/** The web app, after it showed that it is the one that the user means. */
async function provenWebApp(options: {
  readonly address: string | undefined;
  readonly workspaceDir: string;
  readonly disk: Disk | undefined;
  readonly ownPublicKey: string | null;
}): Promise<ProvenWebApp> {
  const { workspaceDir, ownPublicKey } = options;
  const address =
    options.address === undefined ? undefined : checkAddress(options.address);
  const webApp = address
    ? await askWebApp(address)
    : await findWebApp(workspaceDir, options.disk);
  if (!webApp) {
    throw new Error(
      address
        ? `No web app of Atelier answers at ${address}.`
        : [
            `Cannot connect to the web app for ${workspaceDir}.`,
            ...webAppHelp(workspaceDir),
            "For a web app elsewhere, use: atelier auth request-from <address>",
          ].join("\n"),
    );
  }
  const found = proven(webApp);
  const { identity, url } = found;
  // With https, the certificate proves the address.
  if (isOnThisMachine(url) && identity.publicKey !== ownPublicKey) {
    throw new Error(
      `The web app at ${url} is not one of your user on this machine. If you reach it through a tunnel, make a key in its browser app and use: atelier auth login ${url} --public-key=<text>`,
    );
  }
  return found;
}
