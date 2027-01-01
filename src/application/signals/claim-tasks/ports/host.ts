import type { NewTask, PlaybookBundle } from "../../../../model/index.ts";

export interface ClaimHost {
  /** `happened` says what somebody did, for the list of who changed what. */
  notify(reason: string, happened?: string): void;
  inInitiative<T>(id: string, fn: () => Promise<T>): Promise<T>;
  /** What the Playbook of the current initiative adds to tasks, or null if it is not loaded. */
  readonly currentPlaybook: () => Promise<Pick<
    PlaybookBundle,
    "taskOrigins"
  > | null>;
  /** Rejects a change to the current initiative if its Playbook is not loaded. */
  assertWritable(): Promise<void>;
  /** Adds the Playbook to a task if its action is from one. */
  actionOwners(): Promise<
    <T extends NewTask>(task: T) => T & { readonly playbook?: string }
  >;
}
