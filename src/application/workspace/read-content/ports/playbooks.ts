import type { CollectionSpec } from "../../../../model/index.ts";

export interface ContentPlaybooks {
  activeCollections(playbookId: string): readonly CollectionSpec[];
}
