import type {
  CollectionRecord,
  DependencyBaseline,
  Initiative,
  Iteration,
  Page,
} from "../../../../model/index.ts";
import type { ContentState } from "../../dependencies.ts";

export interface UnarchiveStore {
  getSnapshot(): Promise<ContentState>;
  getInitiative(): Promise<Initiative>;
  saveInitiative(initiative: Initiative): Promise<void>;
  saveIteration(iteration: Iteration): Promise<void>;
  deleteIteration(id: string): Promise<void>;
  savePage(page: Page): Promise<void>;
  saveRecord(collection: string, record: CollectionRecord): Promise<void>;
  getDependencyBaseline(): Promise<DependencyBaseline>;
  saveDependencyBaseline(baseline: DependencyBaseline): Promise<void>;
}
