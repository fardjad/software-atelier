export interface KeyStore {
  runExclusive<T>(fn: () => Promise<T>): Promise<T>;
  listSavedKeys(localName: string): Promise<readonly string[]>;
  saveSavedKeys(localName: string, names: readonly string[]): Promise<void>;
  listKeysOfDeleted(): Promise<Readonly<Record<string, readonly string[]>>>;
  forgetKeysOfDeleted(
    localName: string,
    names: readonly string[],
  ): Promise<void>;
}
