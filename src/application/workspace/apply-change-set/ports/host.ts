import type { ChangeAuthor } from "../../content-changes.ts";

export interface ChangeSetHost {
  /** `happened` says what somebody did, for the list of who changed what. */
  notify(reason: string, happened?: string): void;
  /** Who makes the current change. */
  author(): Promise<ChangeAuthor>;
}
