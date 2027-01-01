import type {
  CollectionSpec,
  PlaybookBundle,
} from "../../../../model/index.ts";

export interface DeletePagesPlaybooks {
  activeBundle(
    playbookId: string,
  ): Pick<PlaybookBundle, "alignment" | "onDeletePages"> | undefined;
  activeCollections(playbookId: string): readonly CollectionSpec[];
}
