import type { ActorId } from "../access/index.ts";
import type { PhaseId, RecordRef } from "../workspace/index.ts";

/** A place that an inbox entry leads to. */
export interface InboxLink {
  /** The slug of the page. */
  readonly page: string;
  /** The element on this page to scroll to. */
  readonly anchor?: string;
  readonly label: string;
}

export interface InboxEntry {
  readonly id: string;
  readonly summary: string;
  readonly phase: PhaseId;
  readonly targetId?: string;
  readonly initiativeId: string;
  /**
   * Without this, the entry reports finished work. `stopped` means that the work ended with
   * something open.
   */
  readonly kind?: "failed" | "skipped" | "waiting" | "stopped";
  /**
   * The records that a finished task asks the user about. A snapshot only has those that are not
   * settled yet.
   */
  readonly awaits?: readonly RecordRef[];
  readonly link?: InboxLink;
  /** The tasks this entry reports. */
  readonly signalId?: string;
  readonly taskIds?: readonly string[];
  /** In a snapshot, whether whoever asks has read it. In the file, whether it counts as read for everybody. */
  readonly read: boolean;
  /** The people who signed in and read it. A snapshot leaves it out. */
  readonly readBy?: readonly ActorId[];
  readonly createdAt: string;
}

/**
 * What an entry of a snapshot reports. One that asked about records waits for the user as long as
 * one of them is not settled.
 */
export function inboxKindOf({ kind, awaits }: InboxEntry): InboxEntry["kind"] {
  if (awaits?.length) return "waiting";
  return kind === "waiting" && awaits ? undefined : kind;
}
