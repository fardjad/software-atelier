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
  /** The initiative the work belongs to. Signals from before this field was added lack it. */
  readonly initiativeId?: string;
  readonly items: readonly SignalItem[];
  readonly status: "pending" | "acknowledged" | "completed";
  readonly createdAt: string;
  readonly acknowledgedAt?: string;
  /** Identifies the current claim, so an agent that lost its claim cannot complete the signal. */
  readonly claimId?: string;
  /** When the claim lapses and the signal is offered to listeners again. */
  readonly claimExpiresAt?: string;
  readonly completedAt?: string;
  readonly agentSummary?: string;
}

export const DEFAULT_CLAIM_LEASE_MS = 30 * 60 * 1000;

/** True when an agent claimed the signal but its claim has lapsed. */
export function isSignalClaimExpired(signal: Signal, nowMs: number): boolean {
  if (signal.status !== "acknowledged") return false;
  // Signals claimed before claims had an expiry fall back to their pickup time.
  const expiresAt = signal.claimExpiresAt
    ? Date.parse(signal.claimExpiresAt)
    : Date.parse(signal.acknowledgedAt ?? signal.createdAt) +
      DEFAULT_CLAIM_LEASE_MS;
  return !(expiresAt > nowMs);
}

export function isSignalClaimable(signal: Signal, nowMs: number): boolean {
  return signal.status === "pending" || isSignalClaimExpired(signal, nowMs);
}
