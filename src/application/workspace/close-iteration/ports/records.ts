/** What the archive policy of a Playbook can change while an iteration is closed. */
export interface IterationRecords {
  upsertRecord(
    collection: string,
    data: Readonly<Record<string, unknown>>,
    id: string,
  ): Promise<unknown>;
  deleteRecord(collection: string, id: string): Promise<unknown>;
}
