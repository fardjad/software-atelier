import type {
  AlignmentPolicy,
  ArchivePolicy,
  CollectionSpec,
} from "../../../../model/index.ts";

export interface IterationPlaybooks {
  activeBundle(playbookId: string):
    | {
        readonly alignment?: AlignmentPolicy;
        readonly archive?: ArchivePolicy;
      }
    | undefined;
  activeCollections(playbookId: string): readonly CollectionSpec[];
}
