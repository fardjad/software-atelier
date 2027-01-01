import type { ChangeAuthor } from "../../content-changes.ts";

export interface RecordHost {
  /** Runs a change that can withdraw or continue the work of an agent. */
  changeSource<T>(fn: () => Promise<T>): Promise<T>;
  /** `happened` says what somebody did, for the list of who changed what. */
  notify(reason: string, happened?: string): void;
  /** Who makes the current change. */
  author(): Promise<ChangeAuthor>;
}
