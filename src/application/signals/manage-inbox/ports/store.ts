import type { InboxEntry } from "../../../../model/index.ts";

export interface InboxStore {
  runExclusive<T>(fn: () => Promise<T>): Promise<T>;
  listInbox(): Promise<readonly InboxEntry[]>;
  saveInbox(entries: readonly InboxEntry[]): Promise<void>;
}
