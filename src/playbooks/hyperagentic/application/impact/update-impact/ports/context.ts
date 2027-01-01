import type { OperationContext } from "../../../../../../model/index.ts";

export type UpdateImpactContext = Pick<OperationContext, "read" | "sendTask">;
