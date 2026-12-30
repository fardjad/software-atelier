import type { OperationContext } from "../../../../../../model/index.ts";

export type StartGrillingContext = Pick<
  OperationContext,
  "read" | "applyChangeSet" | "reconcile" | "sendTask"
>;
