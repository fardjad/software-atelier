import type {
  AlignmentPolicy,
  CollectionSpec,
  PlaybookBundle,
} from "../../../../model/index.ts";

export interface RecordPlaybooks {
  activeBundle(playbookId: string):
    | {
        readonly alignment?: AlignmentPolicy;
        readonly checkRecordDelete?: PlaybookBundle["checkRecordDelete"];
      }
    | undefined;
  activeCollections(playbookId: string): readonly CollectionSpec[];
}
