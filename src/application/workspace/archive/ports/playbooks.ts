import type {
  CollectionSpec,
  PlaybookBundle,
} from "../../../../model/index.ts";

export interface ArchivePlaybooks {
  activeBundle(
    playbookId: string,
  ): Pick<PlaybookBundle, "alignment" | "archive" | "onArchive"> | undefined;
  activeCollections(playbookId: string): readonly CollectionSpec[];
}
