export interface InstanceProjectFiles {
  /** The project files that changed under a claim which did not end with a result. */
  leftFiles(claimId: string): Promise<readonly string[]>;
}
