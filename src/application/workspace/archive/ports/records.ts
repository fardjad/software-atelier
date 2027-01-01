/** What the hook of a Playbook can change while pages are archived. */
export interface ArchiveRecords {
  upsertRecord(
    collection: string,
    data: Readonly<Record<string, unknown>>,
    id: string,
  ): Promise<unknown>;
  deleteRecord(collection: string, id: string): Promise<unknown>;
}
