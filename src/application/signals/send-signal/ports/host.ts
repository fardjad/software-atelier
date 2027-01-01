import type { PlaybookBundle, RoleCatalog } from "../../../../model/index.ts";

export interface SendHost {
  /** `happened` says what somebody did, for the list of who changed what. */
  notify(reason: string, happened?: string): void;
  /** Runs a change to the content of the initiative, under the rules for such changes. */
  change<T>(fn: () => Promise<T>): Promise<T>;
  inInitiative<T>(id: string, fn: () => Promise<T>): Promise<T>;
  /** What the Playbook of the current initiative adds to tasks, or null if it is not loaded. */
  currentPlaybook(): Promise<Pick<PlaybookBundle, "taskOrigins"> | null>;
  /** The built-in agents of the current initiative. */
  roles(): Promise<RoleCatalog>;
  /** Rejects a change to the current initiative if its Playbook is not loaded. */
  assertWritable(): Promise<void>;
}
