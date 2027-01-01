/** The one signing key of this machine, and what happens when it changes. */
import {
  type KeyId,
  type Registry,
  withSigningKey,
} from "../../../model/index.ts";
import { requireAdmin } from "../callers.ts";
import type {
  CurrentSigningKey,
  Here,
  KeyRegistry,
  SigningKey,
} from "../ports.ts";
import type { SigningKeyStore } from "./ports/store.ts";

/** Going on would end every key, so somebody has to say so first. */
export class SigningKeyChangedError extends Error {
  override readonly name = "SigningKeyChangedError";
}

const HOW_TO_ACCEPT =
  "To do that, run `atelier serve --new-signing-key` in a terminal.";

const PLACE = {
  store: "the password store",
  variable: "a variable",
} as const;

export class ChangeSigningKey implements CurrentSigningKey {
  readonly #registry: KeyRegistry;
  readonly #store: SigningKeyStore;
  readonly #here: Here;
  #loaded: SigningKey | undefined;

  constructor(
    ports: { readonly registry: KeyRegistry; readonly store: SigningKeyStore },
    here: Here,
  ) {
    this.#registry = ports.registry;
    this.#store = ports.store;
    this.#here = here;
  }

  /**
   * Finds the signing key when the web app starts, and makes the first one. If it finds another one
   * than the registry names, it changes nothing, unless `accept` says that all keys may end.
   */
  async open({ accept = false } = {}): Promise<void> {
    // A password store can ask you first, and the registry must not be locked for so long.
    let found = await this.#store.read();
    const isKnown = ({ signingKey }: Registry) =>
      found.key !== null &&
      signingKey?.from === found.source &&
      signingKey.publicKey === found.key.publicKey;
    await this.#save(async (registry) => {
      const known = registry.signingKey;
      // Another web app can have made one in the meantime.
      if (known && !isKnown(registry)) found = await this.#store.read();
      const { source, key } = found;
      if (key && isKnown(registry)) {
        if (!accept) return { key };
        if (source === "variable") {
          throw new Error(
            "The variable still has the signing key that Atelier uses now. Put a new one in it first.",
          );
        }
      }
      if (known && !accept) {
        throw new SigningKeyChangedError(
          known.from === source
            ? `The signing key in ${PLACE[source]} is ${key ? "not the one that Atelier used before" : "gone"}. Going on with another one ends all keys, in every workspace. ${HOW_TO_ACCEPT}`
            : `The signing key was in ${PLACE[known.from]}, and now comes from ${PLACE[source]}. Going on ends all keys, in every workspace. ${HOW_TO_ACCEPT}`,
        );
      }
      // Whoever accepts a change of the store wants a key that nobody else can have.
      return key && (source === "variable" || !known)
        ? { key }
        : this.#store.create();
    });
  }

  /** Makes a new signing key, which ends all keys, also that of the admin who asks. */
  async replace(by: KeyId): Promise<void> {
    await this.#save(async (registry) => {
      requireAdmin(registry, by, this.#here);
      if (registry.signingKey?.from === "variable") {
        throw new Error(
          "The signing key comes from a variable. Change the variable, in the same way for all your projects, and start the web app with the flag for a new signing key.",
        );
      }
      return this.#store.create();
    }, by);
  }

  async current(registry: Registry): Promise<SigningKey> {
    const wanted = registry.signingKey?.publicKey;
    if (wanted && this.#loaded?.publicKey === wanted) return this.#loaded;
    const { key } = await this.#store.read();
    if (!key || key.publicKey !== wanted) {
      throw new SigningKeyChangedError(
        "Another web app uses a new signing key, and this one does not have it. Start this web app again with the new one.",
      );
    }
    this.#loaded = key;
    return key;
  }

  /** Uses this key from now on. If the registry cannot be saved, everything stays as it was. */
  async #save(
    choose: (registry: Registry) => Promise<{
      readonly key: SigningKey;
      readonly undo?: () => Promise<void>;
    }>,
    by?: KeyId,
  ): Promise<void> {
    let undo: (() => Promise<void>) | undefined;
    try {
      this.#loaded = await this.#registry.change(async (registry) => {
        const chosen = await choose(registry);
        undo = chosen.undo;
        const { source: from, publicKey } = chosen.key;
        const known = registry.signingKey;
        const isSame = known?.from === from && known.publicKey === publicKey;
        return [
          isSame
            ? registry
            : withSigningKey(registry, { from, publicKey }, this.#here.now()),
          chosen.key,
          isSame
            ? undefined
            : {
                ...(by ? { by } : {}),
                action: "Changed the signing key, which ended all keys",
                workspace: this.#here.workspace,
              },
        ];
      });
    } catch (err) {
      await undo?.();
      throw err;
    }
  }
}
