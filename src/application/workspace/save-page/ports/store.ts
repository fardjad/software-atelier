import type { DependencyBaseline, Page } from "../../../../model/index.ts";
import type { ContentState } from "../../dependencies.ts";

export interface PageStore {
  getSnapshot(): Promise<
    ContentState & {
      readonly initiative: { readonly enabledPhases: readonly string[] };
    }
  >;
  savePage(page: Page): Promise<void>;
  deletePage(slug: string): Promise<void>;
  getDependencyBaseline(): Promise<DependencyBaseline>;
  saveDependencyBaseline(baseline: DependencyBaseline): Promise<void>;
}
