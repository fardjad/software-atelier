import type { EvaluatedImpact } from "../../../../model/index.ts";

export interface ImpactContent {
  snapshot(): Promise<{ readonly impact: EvaluatedImpact }>;
}
