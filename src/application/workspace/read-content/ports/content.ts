import type {
  CollectionRecordsMap,
  Comment,
  Initiative,
  InitiativeDriftReport,
  Iteration,
  Page,
  PageState,
  PageTemplate,
} from "../../../../model/index.ts";

/** The content of an initiative, as everyone sees it. */
export interface ReadableContent {
  snapshot(): Promise<{
    readonly initiative: Initiative;
    readonly playbook: { readonly id: string };
    readonly pages: readonly Page[];
    readonly records: CollectionRecordsMap;
    readonly templates: readonly PageTemplate[];
    readonly comments: readonly Comment[];
    readonly iterations: readonly Iteration[];
    readonly drift: InitiativeDriftReport;
    readonly pageStates: Readonly<Record<string, PageState>>;
  }>;
}
