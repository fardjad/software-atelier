/** What `auth login` and `auth request` share: they save a login, and end the one before it. */
import type { Logins } from "../../adapters/access/logins.ts";
import type { KeyInfo } from "../../protocol/keys.ts";
import { endKey } from "../../shared/program-key.ts";
import { type ProvenWebApp, shownAddress } from "../../shared/web-app.ts";

/** Lets this folder use the key, and returns what the user should know. */
export async function saveLogin(options: {
  readonly webApp: ProvenWebApp;
  readonly key: string;
  readonly info: KeyInfo;
  readonly logins: Logins;
  readonly workspaceDir: string;
}): Promise<string> {
  const { webApp, key, info, logins, workspaceDir } = options;
  const { identity, url } = webApp;
  const before = await logins.find(identity);
  const oldKey = before && (await logins.keyOf(before));
  await logins.save({ ...identity, address: url, keyId: info.id }, key);
  await logins.link(workspaceDir, identity);
  // The new one is saved first, so a listener that runs finds it.
  if (oldKey && before.keyId !== info.id) {
    await endKey(webApp, oldKey).catch(() => {});
  }
  const saved = await logins.find(identity);
  return [
    `Signed in to ${shownAddress(url)} as ${info.person}, with the key "${info.name}".`,
    ...(saved?.inStore
      ? []
      : [
          "This machine has no password store, so the key is in a file that only your user can read.",
        ]),
    ...(before?.inStore && !saved?.inStore
      ? [
          "An older login can still be in a password store that this command cannot reach. End its key in the browser if it still works.",
        ]
      : []),
  ].join("\n");
}
