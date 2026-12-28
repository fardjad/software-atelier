import type { RecordRef } from "./tasks.ts";
import type { PageType } from "./templates.ts";

/**
 * Open playbook-defined phase identifier.
 * Core never assumes a fixed list of phase IDs; order and metadata come from the active Playbook.
 */
export type PhaseId = string;

export interface PhaseMeta {
  readonly id: PhaseId;
  readonly label: string;
  readonly shortLabel: string;
  readonly description: string;
}

/** The settings of an initiative. */
export interface Initiative {
  /** The name of its folder in the workspace. */
  readonly id: string;
  readonly title: string;
  readonly goal: string;
  readonly playbookId: string;
  /** The version of the data that the Playbook stores here. The upgrade gate compares it. */
  readonly playbookDataVersion?: number;
  readonly enabledPhases: readonly PhaseId[];
  /** What the built-in agents may cost each day, in dollars. Without it, there is no limit. */
  readonly agentLimitPerDay?: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface InitiativeSummary {
  readonly id: string;
  readonly title: string;
  readonly goal: string;
  readonly playbookId: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export type PageState = "open" | "aligned" | "settled";

export interface IterationPage {
  readonly slug: string;
  readonly phase: PhaseId;
  readonly pageType?: PageType;
  readonly title: string;
  readonly summary: string;
  readonly body: string;
  /** Set if the page stayed in its phase. This is how it was when the iteration was closed. */
  readonly copy?: true;
}

export interface ArchivedPhaseSnapshot {
  readonly id: PhaseId;
  readonly label: string;
  readonly order: number;
  readonly connectorLabel?: string;
}

export interface Iteration {
  readonly id: string;
  readonly number: number;
  readonly closedAt: string;
  readonly summary: string;
  /** Generic phase-ordered map of archived pages (primary v2 representation). */
  readonly pagesByPhase: Readonly<Record<PhaseId, readonly IterationPage[]>>;
  /** Snapshot of Playbook phase metadata at close time so archives remain readable if phases change later. */
  readonly phaseSnapshots?: readonly ArchivedPhaseSnapshot[];
  /** Relevant Playbook collection record IDs snapshotted by ArchivePolicy (e.g. { decisions: [...] }). */
  readonly collections?: Readonly<Record<string, readonly string[]>>;
  /** Opaque Playbook-defined archive payload (rendered by the Playbook's archive stage renderer). */
  readonly artifacts?: Readonly<Record<string, unknown>>;
  readonly impactSummary?: string;
}

export interface Page {
  readonly slug: string;
  readonly phase: PhaseId;
  readonly pageType: PageType;
  /** Which Playbook or extension the page type is from. Only in results, and never saved. */
  readonly playbook?: string;
  readonly order: number;
  readonly parentSlug?: string;
  readonly dependsOn?: readonly string[];
  readonly title: string;
  readonly summary: string;
  readonly guidance?: string;
  readonly body: string;
  readonly updatedAt: string;
  /** Derived on read and never persisted. Pass back as `ifRevision` to detect concurrent edits. */
  readonly revision?: string;
}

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
  readonly read: boolean;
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

/**
 * Normalizes enabled phase IDs against a Playbook's ordered phases and requiredPhases.
 */
export function normalizeEnabledPhases(
  phases: readonly PhaseId[],
  orderedPlaybookPhases: readonly PhaseId[] = [],
  requiredPhases: readonly PhaseId[] = [],
): readonly PhaseId[] {
  const set = new Set<PhaseId>(phases);
  for (const req of requiredPhases) {
    set.add(req);
  }
  if (orderedPlaybookPhases.length === 0) {
    return Array.from(set);
  }
  const ordered = orderedPlaybookPhases.filter((p) => set.has(p));
  const extras = Array.from(set).filter(
    (p) => !orderedPlaybookPhases.includes(p),
  );
  return [...ordered, ...extras];
}

export function listIterationPages(
  iteration: Iteration,
): readonly IterationPage[] {
  const out: IterationPage[] = [];
  const seen = new Set<string>();
  const orderedPhases =
    iteration.phaseSnapshots && iteration.phaseSnapshots.length > 0
      ? [...iteration.phaseSnapshots]
          .sort((a, b) => a.order - b.order)
          .map((p) => p.id)
      : Object.keys(iteration.pagesByPhase ?? {});
  for (const phaseId of orderedPhases) {
    for (const p of iteration.pagesByPhase?.[phaseId] ?? []) {
      if (!seen.has(p.slug)) {
        seen.add(p.slug);
        out.push(p);
      }
    }
  }
  for (const pages of Object.values(iteration.pagesByPhase ?? {})) {
    for (const p of pages) {
      if (!seen.has(p.slug)) {
        seen.add(p.slug);
        out.push(p);
      }
    }
  }
  return out;
}
