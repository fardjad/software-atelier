import type {
  ArtifactEdge,
  CollectionRecordsMap,
  Comment,
  Iteration,
  IterationSearchEntry,
  Page,
} from "../../../../model/index.ts";

export interface SearchContent {
  snapshot(): Promise<{
    readonly initiative: { readonly id: string };
    readonly playbook: { readonly id: string };
    readonly pages: readonly Page[];
    readonly records: CollectionRecordsMap;
    readonly drift: { readonly edges: readonly ArtifactEdge[] };
    readonly comments: readonly Comment[];
    readonly iterations: readonly Iteration[];
    readonly iterationSearchEntries?: Readonly<
      Record<string, readonly IterationSearchEntry[]>
    >;
  }>;
}
