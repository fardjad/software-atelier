import type {
  CollectionSpec,
  PlaybookBundle,
} from "../../../../model/index.ts";

export interface UnarchivePlaybooks {
  activeBundle(
    playbookId: string,
  ): Pick<PlaybookBundle, "alignment" | "archive" | "onUnarchive"> | undefined;
  activeCollections(playbookId: string): readonly CollectionSpec[];
}
