import type { ActorRef } from "../access/index.ts";
import type { CoreSignalAction } from "../workspace/index.ts";
import type { Task } from "./tasks.ts";

export type SignalTarget = "workspace" | "self-dev";

/** What the user typed in the console of an instance. */
export const MESSAGE_ACTION = "message" satisfies CoreSignalAction;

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

export interface UserMessage {
  /** The id of what the agent did then, a dot, and a number. */
  readonly id: string;
  readonly text: string;
  readonly at: string;
  /** Whoever typed it, as the web app saw it. Missing without a login. */
  readonly by?: ActorRef;
}
