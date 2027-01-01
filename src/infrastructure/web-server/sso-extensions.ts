/** Gives the access area the extensions that can sign people in. */
import type { SsoExtensions } from "../../application/access/index.ts";
import { localNameOf } from "../../model/index.ts";
import type { UseCases } from "../shared/atelier.ts";
import type { ExtensionHost } from "./extension-host.ts";

export function ssoExtensions(
  { contentChanges, manageInitiatives }: UseCases,
  host: Pick<ExtensionHost, "loaded">,
): SsoExtensions {
  return {
    list: () =>
      host.loaded.filter(({ module }) => module.auth).map(({ id }) => id),
    find: (id) => host.loaded.find((e) => e.id === id)?.module.auth,
    initiatives: () =>
      // Not only those that whoever asks now can see.
      contentChanges.byItself(async () => {
        const all = await manageInitiatives.listInitiatives();
        return new Map(all.map((one) => [one.id, localNameOf(one)]));
      }),
  };
}
