/** What the controllers saved in the password store. */
import type { KeyStore } from "./ports/store.ts";

export class ManageModelKeys {
  readonly #store: KeyStore;

  constructor(store: KeyStore) {
    this.#store = store;
  }

  /** The names of its keys and logins. The values are only in the password store. */
  listSavedKeys(localName: string): Promise<readonly string[]> {
    return this.#store.listSavedKeys(localName);
  }

  changeSavedKeys(
    localName: string,
    change: {
      readonly add?: readonly string[];
      readonly remove?: readonly string[];
    },
  ): Promise<void> {
    return this.#store.runExclusive(async () => {
      const before = await this.#store.listSavedKeys(localName);
      const kept = before.filter((n) => !change.remove?.includes(n));
      await this.#store.saveSavedKeys(localName, [
        ...new Set([...kept, ...(change.add ?? [])]),
      ]);
    });
  }

  /** The keys and logins of deleted initiatives, which a controller has to remove. */
  listKeysOfDeleted(): Promise<Readonly<Record<string, readonly string[]>>> {
    return this.#store.listKeysOfDeleted();
  }

  forgetKeysOfDeleted(
    localName: string,
    names: readonly string[],
  ): Promise<void> {
    return this.#store.runExclusive(() =>
      this.#store.forgetKeysOfDeleted(localName, names),
    );
  }
}
