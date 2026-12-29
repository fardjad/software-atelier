import type {
  CollectionRecord,
  DependencyBaseline,
  Page,
} from "../../../../model/index.ts";
import type { ContentState } from "../../dependencies.ts";

export interface ChangeSetStore {
  getSnapshot(): Promise<ContentState>;
  saveRecord(collection: string, record: CollectionRecord): Promise<void>;
  savePage(page: Page): Promise<void>;
  getDependencyBaseline(): Promise<DependencyBaseline>;
  saveDependencyBaseline(baseline: DependencyBaseline): Promise<void>;
}
