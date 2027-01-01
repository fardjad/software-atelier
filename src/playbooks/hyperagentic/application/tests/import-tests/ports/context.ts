import type { OperationContext } from "../../../../../../model/index.ts";

export type ImportTestsContext = Pick<
  OperationContext,
  "read" | "applyChangeSet"
>;
