/** `atelier auth logout`: ends the key of this folder in its web app, and deletes it here. */

import type { Logins } from "../../adapters/access/logins.ts";
import type { Disk } from "../../adapters/persistence/disk.ts";
import { KEY_VARIABLE, LoginNeededError } from "../../shared/connection.ts";
import { findWebApp } from "../../shared/find-web-app.ts";
import type { Program } from "../../shared/program.ts";
import { endKey } from "../../shared/program-key.ts";
import { askWebApp } from "../../shared/web-app.ts";

export async function logOut(options: {
  readonly workspaceDir: string;
  readonly disk: Disk | undefined;
  readonly logins: Logins;
  readonly program: Program;
}): Promise<void> {
  const { workspaceDir, logins, program } = options;
  const local = await findWebApp(workspaceDir, options.disk);
  const login =
    (local?.identity
      ? await logins.find(local.identity)
      : await logins.ofWorkspace(workspaceDir)) ??
    (await logins.ofFolder(workspaceDir));
  if (!login) {
    throw new Error(
      program.env[KEY_VARIABLE]
        ? `The key of this folder is in ${KEY_VARIABLE}. Remove the variable, and end the key in the browser.`
        : "This folder has no login.",
    );
  }
  const key = await logins.keyOf(login);
  const webApp = local ?? (await askWebApp(login.address));
  const isTheOne =
    webApp?.identity?.publicKey === login.publicKey &&
    webApp.identity.workspace === login.workspace;
  let isEnded = false;
  if (webApp && key && isTheOne) {
    isEnded = await endKey(webApp, key).then(
      () => true,
      // A key that does not work any more has ended.
      (err) => err instanceof LoginNeededError,
    );
  }
  const isGone = await logins.delete(login);
  program.out(
    `${[
      isEnded
        ? `Signed out of ${login.address}. The key does not work any more.`
        : `The login for ${login.address} is deleted from this machine. The web app did not answer, so the key still works there. End it in the browser.`,
      ...(isGone
        ? []
        : [
            "The key can still be in a password store that this command cannot reach.",
          ]),
      ...(program.env[KEY_VARIABLE]
        ? [`Commands still use the key in ${KEY_VARIABLE}.`]
        : []),
    ].join("\n")}\n`,
  );
}
