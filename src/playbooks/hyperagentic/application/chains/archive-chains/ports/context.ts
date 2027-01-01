import type { ArchiveContext } from "../../../../../../model/index.ts";

export type ArchiveChainsContext = Omit<ArchiveContext, "collections">;
