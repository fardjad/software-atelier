import { findLocalName, idInLocalName } from "../../../model/index.ts";
import { InitiativeNotFoundError } from "../errors.ts";
import type { VersionState, VersionStore } from "./ports/store.ts";
import { assertCurrentVersions } from "./upgrade-gate.ts";

export class CheckVersions {
  readonly #store: VersionStore;

  constructor(ports: { readonly store: VersionStore }) {
    this.#store = ports.store;
  }

  /**
   * Throws a `WorkspaceVersionError` if the stored data is older or newer than this program. A
   * program that keeps running has to ask again, because the branch can change.
   */
  async checkVersions(): Promise<void> {
    await this.#store.recoverVersionState();
    await this.readCurrentVersions();
  }

  /** Reads the version state and checks it in the same consistent read. */
  readCurrentVersions(): Promise<VersionState> {
    return this.#store.readTogether(async () => {
      const current = await this.#store.readVersionState();
      assertCurrentVersions(current.stored, current.playbooks);
      return current;
    });
  }

  /** Fails if nothing may be saved in the files of an initiative on this machine. */
  async checkLocalData(localName: string): Promise<void> {
    await this.checkVersions();
    const versions = await this.#store.readLocalVersions();
    // On another branch, it still has its version here.
    if (findLocalName(localName, Object.keys(versions?.initiatives ?? {}))) {
      return;
    }
    if (!(await this.#store.findInitiative(localName))) {
      throw new InitiativeNotFoundError(idInLocalName(localName) ?? localName);
    }
  }
}
