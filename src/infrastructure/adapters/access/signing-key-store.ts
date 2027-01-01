import type { SigningKey } from "../../../application/access/index.ts";
import { MissingSecretStoreError, type SecretStore } from "../secret-store.ts";
import { newSecret, openSigningKey } from "./signing-key.ts";

export const SIGNING_KEY_VARIABLE = "ATELIER_SIGNING_KEY";
const NAME = "signing-key";

/** Finds the signing key in the password store, and in a variable only where there is no store. */
export class SigningKeyInStore {
  readonly #secrets: SecretStore;
  readonly #variable: string | undefined;

  constructor(
    secrets: SecretStore,
    variable: string | undefined = process.env[SIGNING_KEY_VARIABLE],
  ) {
    this.#secrets = secrets;
    this.#variable = variable;
  }

  async read(): Promise<{
    readonly source: SigningKey["source"];
    readonly key: SigningKey | null;
  }> {
    let saved: string | null;
    try {
      saved = await this.#secrets.get(NAME);
    } catch (err) {
      if (!(err instanceof MissingSecretStoreError)) throw err;
      return { source: "variable", key: this.#fromVariable() };
    }
    if (saved === null) return { source: "store", key: null };
    const key = openSigningKey(saved, "store");
    if (!key) {
      throw new Error("The signing key in the password store is damaged.");
    }
    return { source: "store", key };
  }

  async create(): Promise<{
    readonly key: SigningKey;
    readonly undo: () => Promise<void>;
  }> {
    const secret = newSecret();
    const before = await this.#secrets.get(NAME);
    await this.#secrets.set(NAME, secret);
    // A store that does not keep it would end every key at the next start.
    const key = openSigningKey((await this.#secrets.get(NAME)) ?? "", "store");
    if (!key)
      throw new Error("The password store did not save the signing key.");
    return {
      key,
      undo: () =>
        before === null
          ? this.#secrets.delete(NAME)
          : this.#secrets.set(NAME, before),
    };
  }

  #fromVariable(): SigningKey {
    const how = `Set ${SIGNING_KEY_VARIABLE} to 32 random bytes, for example from \`openssl rand -base64 32\`, and keep it the same.`;
    if (!this.#variable) {
      throw new Error(`This machine has no password store. ${how}`);
    }
    const key = openSigningKey(this.#variable, "variable");
    if (!key)
      throw new Error(`${SIGNING_KEY_VARIABLE} is no signing key. ${how}`);
    return key;
  }
}
