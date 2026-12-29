import type { CollectionSpec } from "../../../../model/index.ts";

export interface SearchPlaybooks {
  activeCollections(playbookId: string): readonly CollectionSpec[];
}
