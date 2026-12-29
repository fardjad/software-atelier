import type {
  DependencyBaseline,
  Iteration,
  Page,
} from "../../../../model/index.ts";
import type { ContentState } from "../../dependencies.ts";

export interface IterationStore {
  getSnapshot(): Promise<ContentState>;
  saveIteration(iteration: Iteration): Promise<void>;
  savePage(page: Page): Promise<void>;
  deletePage(slug: string): Promise<void>;
  getDependencyBaseline(): Promise<DependencyBaseline>;
  saveDependencyBaseline(baseline: DependencyBaseline): Promise<void>;
}
