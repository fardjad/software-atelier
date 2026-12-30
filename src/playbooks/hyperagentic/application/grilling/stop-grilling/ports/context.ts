import type { OperationContext } from "../../../../../../model/index.ts";

export type StopGrillingContext = Pick<
  OperationContext,
  "read" | "applyChangeSet" | "reconcile"
>;
