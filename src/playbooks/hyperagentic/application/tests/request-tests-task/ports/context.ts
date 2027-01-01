import type { OperationContext } from "../../../../../../model/index.ts";

export type RequestTestsTaskContext = Pick<
  OperationContext,
  "read" | "sendTask"
>;
