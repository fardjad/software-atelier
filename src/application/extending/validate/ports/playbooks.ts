import type {
  CollectionSpec,
  OwnedValidator,
  RoleCatalog,
} from "../../../../model/index.ts";

export interface ValidationPlaybooks {
  activeCollections(playbookId: string): readonly CollectionSpec[];
  validators(playbookId: string): readonly OwnedValidator[];
  roles(playbookId: string): RoleCatalog;
}
