export interface ReadChanges {
  /** The changes of a task, or of one file, page, or record in it. Null if they are not here. */
  read(taskId: string, only?: string): Promise<string | null>;
}
