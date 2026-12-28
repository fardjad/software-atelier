import type { Task } from "./tasks.ts";

export type SignalTarget = "workspace" | "self-dev";

const CORE_ACTIONS = [
  "comment",
  "reconcile",
  "update-page",
  "check-measures",
  "self-dev-edit",
  "message",
] as const;

export type CoreSignalAction = (typeof CORE_ACTIONS)[number];

export const isCoreAction = (action: string): action is CoreSignalAction =>
  CORE_ACTIONS.some((a) => a === action);

/** What the user typed in the console of an instance. */
export const MESSAGE_ACTION = "message" satisfies CoreSignalAction;

/**
 * Core signal actions plus open string actions emitted by Playbooks and Extensions.
 */
export type SignalAction = CoreSignalAction | (string & {});

/** What is saved of a signal. */
export interface StoredSignal {
  readonly id: string;
  readonly signalTarget: SignalTarget;
  /** The initiative the work belongs to. */
  readonly initiativeId: string;
  readonly createdAt: string;
  /** When an agent claimed something of it for the first time. */
  readonly claimedAt?: string;
  readonly tasks: readonly Task[];
}

/** A signal with what follows from its tasks. */
export interface Signal extends StoredSignal {
  /** `waiting` means that everything that is left waits for the user. */
  readonly status: "ready" | "claimed" | "waiting" | "done";
  /** The claim that lasts longest, if several agents work on it. */
  readonly claimId?: string;
  /** When the claim lapses and the signal is offered to listeners again. */
  readonly claimExpiresAt?: string;
  readonly finishedAt?: string;
  /** The results of all tasks. */
  readonly summary?: string;
  /** Time spent waiting for the user. */
  readonly waitedMs?: number;
}

export const DEFAULT_CLAIM_MS = 30 * 60 * 1000;

/** True when an agent claimed the signal but its claim has lapsed. */
export function isSignalClaimExpired(signal: Signal, nowMs: number): boolean {
  if (signal.status !== "claimed") return false;
  return !(Date.parse(signal.claimExpiresAt ?? "") > nowMs);
}
