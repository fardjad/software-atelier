import type {
  ArchivePolicy,
  PlaybookBundle,
  RoleCatalog,
} from "../../../../model/index.ts";

export interface SnapshotPlaybooks {
  activeBundle(playbookId: string):
    | (Pick<PlaybookBundle, "awaitedRecords"> & {
        readonly archive?: ArchivePolicy;
      })
    | undefined;
  roles(playbookId: string): RoleCatalog;
}
