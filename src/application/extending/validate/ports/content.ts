import type {
  CollectionRecordsMap,
  Comment,
  Initiative,
  Iteration,
  Page,
  PageTemplate,
  Playbook,
  Signal,
  ValidationReport,
} from "../../../../model/index.ts";

export interface ValidatedContent {
  snapshot(): Promise<{
    readonly initiative: Initiative;
    readonly playbook: Playbook;
    readonly pages: readonly Page[];
    readonly templates: readonly PageTemplate[];
    readonly records: CollectionRecordsMap;
    readonly comments: readonly Comment[];
    readonly signals: readonly Signal[];
    readonly iterations: readonly Iteration[];
    readonly validation: ValidationReport;
  }>;
}
