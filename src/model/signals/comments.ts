import type { ActorRef } from "../access/index.ts";
import type { PhaseId, RecordRef } from "../workspace/index.ts";

export interface ScreenRegionMetadata {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly matchedComponents: readonly string[];
  readonly textExcerpt?: string;
}

export interface TextSelectionMetadata {
  readonly quote: string;
  readonly prefix?: string;
  readonly suffix?: string;
  readonly containerComponent?: string;
  readonly heading?: string;
  readonly pageSlug?: string;
  /** True when the browser selection was wholly within saved page content (title, summary, or Markdown). */
  readonly inSavedContent?: boolean;
  /** True when Atelier unambiguously found this quote in the saved page when the comment was created. */
  readonly savedAnchor?: boolean;
}

export type CoreCommentTargetKind =
  "page" | "section" | "ui-element" | "screen-region" | "text-selection";

/**
 * Core comment target kinds plus open string kinds contributed by Playbooks and Extensions.
 */
export type CommentTargetKind = CoreCommentTargetKind | (string & {});

export interface CommentTarget {
  readonly kind: CommentTargetKind;
  readonly id: string;
  readonly label?: string;
  /** The page or record around the place, such as `record:<collection>:<id>`. */
  readonly artifactId?: string;
  readonly selector?: string;
  readonly region?: ScreenRegionMetadata;
  readonly textSelection?: TextSelectionMetadata;
}

export interface CommentContext {
  readonly phase: PhaseId;
  readonly selfDev: boolean;
  readonly uiFrozen?: boolean;
  readonly urlPath?: string;
  readonly targetExcerpt?: string;
  readonly viewport?: { readonly width: number; readonly height: number };
}

export interface Comment {
  readonly id: string;
  readonly phase: PhaseId;
  readonly target: CommentTarget;
  readonly author: "human" | "agent";
  /** Whoever wrote it. Missing if there was no login then. */
  readonly actor?: ActorRef;
  /** Whoever changed the words last. */
  readonly editedBy?: ActorRef;
  readonly body: string;
  readonly status: "draft" | "queued" | "sent" | "resolved";
  /** The agent that the user chose. Without it, fixed rules decide. */
  readonly agent?: string;
  /** The first comment of the thread that this one belongs to. */
  readonly replyTo?: string;
  /** The built-in agent that worked on this last. Empty if it was an agent of the user. */
  readonly handledBy?: string;
  readonly context?: CommentContext;
  readonly signalId?: string;
  readonly resolutionNote?: string;
  /** Why an agent did not finish this comment. It is stored here because tasks are local. */
  readonly unfinished?: {
    readonly kind: "failed" | "skipped" | "waiting";
    readonly reason?: string;
    /** The record an agent needs before it can continue. */
    readonly waitsFor?: RecordRef;
    readonly alsoWaitsFor?: readonly RecordRef[];
    readonly at: string;
  };
  readonly createdAt: string;
  readonly updatedAt?: string;
  readonly resolvedAt?: string;
}
