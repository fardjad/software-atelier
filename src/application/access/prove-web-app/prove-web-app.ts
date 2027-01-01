/** Shows a client that this web app holds the signing key, before the client sends its own. */
import type { CurrentSigningKey, Here, KeyRegistry } from "../ports.ts";

const NONCE = /^[A-Za-z0-9_-]{22,128}$/;

export class ProveWebApp {
  readonly #registry: Pick<KeyRegistry, "read">;
  readonly #signing: CurrentSigningKey;
  readonly #here: Here;

  constructor(
    ports: {
      readonly registry: Pick<KeyRegistry, "read">;
      readonly signing: CurrentSigningKey;
    },
    here: Here,
  ) {
    this.#registry = ports.registry;
    this.#signing = ports.signing;
    this.#here = here;
  }

  /**
   * Signs the address at which the client wants to reach it. It has to be one of `ownAddresses`,
   * because another program could pass on the proof of this one with its own address.
   */
  async prove(
    { nonce, address }: { readonly nonce: string; readonly address: string },
    ownAddresses: readonly string[],
  ) {
    if (!NONCE.test(nonce)) {
      throw new Error("A proof needs 22 to 128 random letters and digits.");
    }
    if (!ownAddresses.includes(address)) {
      throw new Error(`This web app is not at ${address}.`);
    }
    const key = await this.#signing.current(await this.#registry.read());
    const { workspace } = this.#here;
    return {
      publicKey: key.publicKey,
      workspace,
      signature: key.signProof({ nonce, address, workspace }),
    };
  }
}
