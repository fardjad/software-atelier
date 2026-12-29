import type {
  CollectionRecord,
  Comment,
  InboxEntry,
  Signal,
} from "../../../../model/index.ts";

export interface FinishStore {
  runExclusive<T>(fn: () => Promise<T>): Promise<T>;
  afterChange(fn: () => unknown): unknown;
  currentInitiativeId(): Promise<string>;
  listSignals(): Promise<readonly Signal[]>;
  saveSignals(signals: readonly Signal[]): Promise<void>;
  listCollectionNames(): Promise<readonly string[]>;
  listRecords(collection: string): Promise<readonly CollectionRecord[]>;
  getRecord(collection: string, id: string): Promise<CollectionRecord | null>;
  getComment(id: string): Promise<Comment | null>;
  saveComment(comment: Comment): Promise<void>;
  listInbox(): Promise<readonly InboxEntry[]>;
  saveInbox(entries: readonly InboxEntry[]): Promise<void>;
}
