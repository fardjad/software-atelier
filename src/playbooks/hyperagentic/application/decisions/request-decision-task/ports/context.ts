import type { OperationContext } from "../../../../../../model/index.ts";

export type RequestDecisionTaskContext = Pick<
  OperationContext,
  "read" | "listTasks" | "sendTask"
>;
