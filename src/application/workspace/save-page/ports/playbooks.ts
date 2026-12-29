import type {
  AlignmentPolicy,
  CollectionSpec,
} from "../../../../model/index.ts";

export interface PagePlaybooks {
  activeBundle(
    playbookId: string,
  ): { readonly alignment?: AlignmentPolicy } | undefined;
  activeCollections(playbookId: string): readonly CollectionSpec[];
}
