import type { OperationContext } from "../../../../../../model/index.ts";

export type SaveRoundContext = Pick<
  OperationContext,
  "read" | "applyChangeSet" | "reconcile" | "sendTask"
>;
