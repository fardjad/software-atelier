import type { CollectionRecord, Signal } from "../../../../model/index.ts";

export interface ReadStore {
  readTogether<T>(fn: () => Promise<T>): Promise<T>;
  currentInitiativeId(): Promise<string>;
  listSignals(): Promise<readonly Signal[]>;
  listCollectionNames(): Promise<readonly string[]>;
  listRecords(collection: string): Promise<readonly CollectionRecord[]>;
}
