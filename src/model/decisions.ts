import type { PhaseId } from "./workspace.ts";

export type ReversalCost = "cheap" | "hard";

export type DecisionStatus = "proposed" | "accepted";

export interface Decision {
  readonly id: string;
  readonly title: string;
  readonly verdict: string;
  readonly rationale: string;
  readonly reversalCost: ReversalCost;
  readonly status: DecisionStatus;
  readonly dependsOn: readonly string[];
  readonly linkedPhases: readonly PhaseId[];
  readonly updatedAt: string;
}
