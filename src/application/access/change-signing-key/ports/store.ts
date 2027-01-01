import type { SigningKeySource } from "../../../../model/index.ts";
import type { SigningKey } from "../../ports.ts";

/** The password store of the system, or a variable where there is none. */
export interface SigningKeyStore {
  /** Fails if there is neither, or if the password store does not open. */
  read(): Promise<{
    readonly source: SigningKeySource;
    readonly key: SigningKey | null;
  }>;
  /** Makes a new one in the password store. `undo` puts back the one from before. */
  create(): Promise<{
    readonly key: SigningKey;
    readonly undo: () => Promise<void>;
  }>;
}
