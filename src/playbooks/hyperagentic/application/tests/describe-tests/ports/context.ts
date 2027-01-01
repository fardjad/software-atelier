import type { OperationContext } from "../../../../../../model/index.ts";

export type DescribeTestsContext = Pick<
  OperationContext,
  "read" | "applyChangeSet"
>;
