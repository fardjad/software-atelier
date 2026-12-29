import type {
  CollectionRecord,
  Comment,
  Signal,
} from "../../../../model/index.ts";

export interface SendStore {
  runExclusive<T>(fn: () => Promise<T>): Promise<T>;
  currentInitiativeId(): Promise<string>;
  listSignals(): Promise<readonly Signal[]>;
  saveSignals(signals: readonly Signal[]): Promise<void>;
  listComments(): Promise<readonly Comment[]>;
  getComment(id: string): Promise<Comment | null>;
  saveComment(comment: Comment): Promise<void>;
  listCollectionNames(): Promise<readonly string[]>;
  listRecords(collection: string): Promise<readonly CollectionRecord[]>;
}
