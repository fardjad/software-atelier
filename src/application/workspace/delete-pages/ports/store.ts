import type {
  CollectionRecord,
  DependencyBaseline,
  Iteration,
  Page,
} from "../../../../model/index.ts";
import type { ContentState } from "../../dependencies.ts";

export interface DeletePagesStore {
  getSnapshot(): Promise<ContentState>;
  savePage(page: Page): Promise<void>;
  deletePage(slug: string): Promise<void>;
  saveRecord(collection: string, record: CollectionRecord): Promise<void>;
  deleteRecord(collection: string, id: string): Promise<void>;
  saveIteration(iteration: Iteration): Promise<void>;
  deleteIteration(id: string): Promise<void>;
  getDependencyBaseline(): Promise<DependencyBaseline>;
  saveDependencyBaseline(baseline: DependencyBaseline): Promise<void>;
}
