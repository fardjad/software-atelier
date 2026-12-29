import type { CollectionRecord } from "../../../../model/index.ts";

export interface AskStore {
  runExclusive<T>(fn: () => Promise<T>): Promise<T>;
  getRecord(collection: string, id: string): Promise<CollectionRecord | null>;
}
