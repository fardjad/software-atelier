import type { OperationContext } from "../../../../../../model/index.ts";

export type ContinueGrillingContext = Pick<
  OperationContext,
  "read" | "applyChangeSet" | "reconcile" | "sendTask"
>;
