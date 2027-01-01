import type { OperationContext } from "../../../../../../model/index.ts";

export type RecordResultContext = Pick<
  OperationContext,
  "read" | "applyChangeSet" | "noteSaved"
>;
