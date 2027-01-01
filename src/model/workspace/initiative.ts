import type { ActorRef, Authored } from "../access/index.ts";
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
export interface Initiative extends Authored {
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
  readonly closedBy?: ActorRef;
  readonly summary: string;
  /** Generic phase-ordered map of archived pages (primary v2 representation). */
  readonly pagesByPhase: Readonly<Record<PhaseId, readonly IterationPage[]>>;
  /** Snapshot of Playbook phase metadata at close time so archives remain readable if phases change later. */
  readonly phaseSnapshots?: readonly ArchivedPhaseSnapshot[];
  /** Relevant record IDs snapshotted by the archive policy, grouped by collection. */
  readonly collections?: Readonly<Record<string, readonly string[]>>;
  /** Opaque Playbook-defined archive payload (rendered by the Playbook's archive stage renderer). */
  readonly artifacts?: Readonly<Record<string, unknown>>;
}

export interface Page extends Authored {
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

export function toIterationPage(page: Page): IterationPage {
  return {
    slug: page.slug,
    phase: page.phase,
    pageType: page.pageType,
    title: page.title,
    summary: page.summary,
    body: page.body,
  };
}
