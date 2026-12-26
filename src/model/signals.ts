import type { CommentTarget, PhaseId } from "./workspace.ts";

export type SignalMode = "single" | "batch";

export type SignalTarget = "workspace" | "self-dev";

export type CoreSignalAction =
  | "comment"
  | "batch-comments"
  | "update-downstream"
  | "migrate"
  | "self-dev-edit";

/**
 * Core signal actions plus open string actions emitted by Playbooks and Extensions.
 */
export type SignalAction = CoreSignalAction | (string & {});

export interface SignalItem {
  readonly action: SignalAction;
  readonly phase?: PhaseId;
  readonly target?: CommentTarget;
  readonly message: string;
  readonly metadata?: Readonly<Record<string, unknown>>;
}

export interface Signal {
  readonly id: string;
  readonly mode: SignalMode;
  readonly signalTarget: SignalTarget;
  readonly items: readonly SignalItem[];
  readonly status: "pending" | "acknowledged" | "completed";
  readonly createdAt: string;
  readonly acknowledgedAt?: string;
  readonly completedAt?: string;
  readonly agentSummary?: string;
}
