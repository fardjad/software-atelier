export interface ProjectFilesHost {
  /** `happened` says what somebody did, for the list of who changed what. */
  notify(reason: string, happened?: string): void;
  inInitiative<T>(id: string, fn: () => Promise<T>): Promise<T>;
}
