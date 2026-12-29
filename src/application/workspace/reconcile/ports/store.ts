import type {
  DependencyBaseline,
  InitiativeDriftReport,
} from "../../../../model/index.ts";
import type { ContentState } from "../../dependencies.ts";

export interface ReconcileStore {
  getSnapshot(): Promise<
    ContentState & { readonly drift: InitiativeDriftReport }
  >;
  getDependencyBaseline(): Promise<DependencyBaseline>;
  saveDependencyBaseline(baseline: DependencyBaseline): Promise<void>;
}
