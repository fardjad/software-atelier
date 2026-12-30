import type { OperationContext } from "../../../../../../model/index.ts";

export type IncorporateDecisionContext = Pick<
  OperationContext,
  | "read"
  | "applyChangeSet"
  | "reconcile"
  | "noteSaved"
  | "noteAligned"
  | "listTasks"
>;
