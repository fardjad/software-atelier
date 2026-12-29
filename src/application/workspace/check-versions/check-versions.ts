import type { VersionStore } from "./ports/store.ts";

export class CheckVersions {
  readonly #store: VersionStore;

  constructor(ports: { readonly store: VersionStore }) {
    this.#store = ports.store;
  }

  /**
   * Throws a `WorkspaceVersionError` if the stored data is older or newer than this program. A
   * program that keeps running has to ask again, because the branch can change.
   */
  checkVersions(): Promise<void> {
    return this.#store.checkVersions();
  }

  /** Fails if nothing may be saved in the files of an initiative on this machine. */
  checkLocalData(localName: string): Promise<void> {
    return this.#store.checkLocalData(localName);
  }
}
