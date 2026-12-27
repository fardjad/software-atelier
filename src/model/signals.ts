import type { RecordRef, Task, TaskSource } from "./tasks.ts";
import type { CommentTarget, PhaseId } from "./workspace.ts";

export type SignalMode = "single" | "batch";

export type SignalTarget = "workspace" | "self-dev";

export type CoreSignalAction =
  | "comment"
  | "batch-comments"
  | "update-downstream"
  | "migrate"
  | "self-dev-edit"
  | "message";

/** What the user typed in the console of an instance. */
export const MESSAGE_ACTION = "message" satisfies CoreSignalAction;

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
  /** The agent that the user chose. Without it, fixed rules decide. */
  readonly agent?: string;
  /** What the work is for, if it is something other than a comment. */
  readonly source?: TaskSource;
  /** Set for a reply: the first comment, and the built-in agent that handled the thread last. */
  readonly thread?: { readonly id: string; readonly agent?: string };
  /** Tasks with the same value were sent to get one thing done, such as a whole plan. */
  readonly execution?: string;
  /** The settled record this item reports, so a task that waits for it does not get it twice. */
  readonly announces?: RecordRef;
  /** Built-in agents leave it to an agent that the user runs, unless the user chose one of them. */
  readonly forExternalAgent?: boolean;
  /** The rule of Auto to use, if it is not the one for the action. */
  readonly autoRule?: string;
}

export interface Signal {
  readonly id: string;
  readonly mode: SignalMode;
  readonly signalTarget: SignalTarget;
  /** The initiative the work belongs to. Signals from before this field was added lack it. */
  readonly initiativeId?: string;
  readonly items: readonly SignalItem[];
  /** The work for each item. The status and the fields below are derived from it. */
  readonly tasks?: readonly Task[];
  /** `waiting` means that everything that is left waits for the user. */
  readonly status: "pending" | "acknowledged" | "waiting" | "completed";
  readonly createdAt: string;
  readonly acknowledgedAt?: string;
  /** Identifies the current claim, so an agent that lost its claim cannot complete the signal. */
  readonly claimId?: string;
  /** When the claim lapses and the signal is offered to listeners again. */
  readonly claimExpiresAt?: string;
  readonly completedAt?: string;
  readonly agentSummary?: string;
  /** Time spent waiting for the user. */
  readonly waitedMs?: number;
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
