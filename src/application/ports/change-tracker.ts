/** What changed while an agent worked, without what the agent said about it. */
export interface DetectedChanges {
  /** Project files, relative to the project folder. */
  readonly files: readonly string[];
  /** Pages and records, such as `page:goals`. */
  readonly artifacts: readonly string[];
  /** The length of the changes themselves, in characters. */
  readonly size: number;
}

/** Finds out what changed in the project and in an initiative. Never fails: it returns null. */
export interface ChangeTracker {
  /** Call this when an agent claims tasks. Later calls compare with this moment. */
  remember(claimId: string, initiativeId: string): Promise<void>;
  /**
   * What changed since `remember`, or since the last kept result of the claim. `collection` holds
   * the results of the tasks, so changes to it do not count.
   */
  detect(
    claimId: string,
    initiativeId: string,
    collection?: string,
  ): Promise<{
    readonly changes: DetectedChanges;
    /** Keeps the changes for these tasks on this machine. */
    readonly keep: (taskIds: readonly string[]) => Promise<void>;
  } | null>;
  /** The changes of a task, or of one file, page, or record in it. Null if they are not here. */
  read(taskId: string, only?: string): Promise<string | null>;
}
