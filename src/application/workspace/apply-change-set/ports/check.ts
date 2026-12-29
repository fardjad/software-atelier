import type { RecordSaveContext } from "../../../../model/index.ts";

export interface ChangeSetCheck {
  /**
   * The check of the Playbook before a record is saved. Returns the data to save, or throws an
   * error that explains why the record cannot be saved.
   */
  checkRecordSave(
    playbookId: string,
    record: RecordSaveContext,
  ): Readonly<Record<string, unknown>>;
}
