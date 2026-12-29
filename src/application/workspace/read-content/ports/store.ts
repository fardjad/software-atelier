import type { CollectionRecord } from "../../../../model/index.ts";

export interface ContentStore {
  getInitiative(): Promise<{ readonly playbookId: string }>;
  getRecord(collection: string, id: string): Promise<CollectionRecord | null>;
}
