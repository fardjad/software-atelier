import type {
  CollectionRecord,
  DependencyBaseline,
} from "../../../../model/index.ts";
import type { ContentState } from "../../dependencies.ts";

export interface RecordStore {
  getSnapshot(): Promise<ContentState>;
  getRecord(collection: string, id: string): Promise<CollectionRecord | null>;
  saveRecord(collection: string, record: CollectionRecord): Promise<void>;
  deleteRecord(collection: string, id: string): Promise<void>;
  getDependencyBaseline(): Promise<DependencyBaseline>;
  saveDependencyBaseline(baseline: DependencyBaseline): Promise<void>;
}
