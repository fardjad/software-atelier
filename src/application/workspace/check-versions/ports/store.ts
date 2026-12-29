export interface VersionStore {
  /** Throws a `WorkspaceVersionError` if the stored data is older or newer than this program. */
  checkVersions(): Promise<void>;
  /** The same for the data of one initiative on this machine. Also fails if it was deleted. */
  checkLocalData(localName: string): Promise<void>;
}
