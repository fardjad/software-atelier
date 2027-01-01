import type { PlaybookBundle } from "../../../../model/index.ts";

export interface FinishHost {
  /** `happened` says what somebody did, for the list of who changed what. */
  notify(reason: string, happened?: string): void;
  inInitiative<T>(id: string, fn: () => Promise<T>): Promise<T>;
  /** What the Playbook of the current initiative adds to tasks, or null if it is not loaded. */
  currentPlaybook(): Promise<Pick<
    PlaybookBundle,
    "awaitedRecords" | "taskOrigins"
  > | null>;
  /** Rejects a change to the current initiative if its Playbook is not loaded. */
  assertWritable(): Promise<void>;
  readonly upsertRecord: (
    collection: string,
    id: string,
    data: Readonly<Record<string, unknown>>,
  ) => Promise<void>;
}
