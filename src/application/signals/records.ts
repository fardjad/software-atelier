/** Reads the records that tasks are about or wait for. */
import type {
  CollectionRecord,
  CollectionRecordsMap,
  RecordRef,
  TaskDelivery,
} from "../../model/index.ts";

export async function readRecords(store: {
  listCollectionNames(): Promise<readonly string[]>;
  listRecords(collection: string): Promise<readonly CollectionRecord[]>;
}): Promise<CollectionRecordsMap> {
  const map: Record<string, readonly CollectionRecord[]> = {};
  for (const name of await store.listCollectionNames()) {
    map[name] = await store.listRecords(name);
  }
  return map;
}

/** Those that still exist. */
export async function existingRecords(
  store: {
    getRecord(collection: string, id: string): Promise<CollectionRecord | null>;
  },
  refs: readonly RecordRef[],
): Promise<CollectionRecord[]> {
  const found = await Promise.all(
    refs.map((ref) => store.getRecord(ref.collection, ref.id)),
  );
  return found.filter((r) => r !== null);
}

/** `answer` is the first one. Most tasks wait for a single record. */
export const delivered = (
  records: readonly CollectionRecord[],
): Pick<TaskDelivery, "answer" | "answers"> => ({
  ...(records[0] ? { answer: records[0] } : {}),
  ...(records.length > 1 ? { answers: records } : {}),
});
