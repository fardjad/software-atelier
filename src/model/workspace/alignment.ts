import type { ArtifactEdge } from "./artifact-graph.ts";
import type { CollectionRecordsMap } from "./collections.ts";
import type { InitiativeDriftReport } from "./drift.ts";
import type { Iteration, Page, PageState, PhaseId } from "./initiative.ts";
import type { WorkspacePlaybook } from "./playbook.ts";
import type { PageTemplate, PageType } from "./templates.ts";

export interface PlaybookTemplateDependency {
  readonly fromPageType: PageType;
  readonly dependsOnPageType: PageType;
  readonly reason: string;
}

export interface PlaybookPhaseFlowEdge {
  readonly from: PhaseId;
  readonly to: PhaseId;
  readonly reason?: string;
}

export type DeclarativeSettleRule =
  | { readonly kind: "no-drift" }
  | {
      readonly kind: "collection-min-count";
      readonly collection: string;
      readonly minCount: number;
    }
  | {
      readonly kind: "collection-field-equals";
      readonly collection: string;
      readonly field: string;
      readonly value: unknown;
      readonly allowEmpty?: boolean;
    };

export interface AlignmentEdgeContext {
  readonly pages: readonly Page[];
  readonly records: CollectionRecordsMap;
  readonly iterations: readonly Iteration[];
  readonly templates: readonly PageTemplate[];
  readonly playbook?: WorkspacePlaybook;
}

export interface AlignmentEvalContext {
  readonly pages: readonly Page[];
  readonly drift: InitiativeDriftReport;
  readonly records: CollectionRecordsMap;
  readonly iterations: readonly Iteration[];
  readonly playbook?: WorkspacePlaybook;
}

/** Something that belongs to a group and is not a page of it, such as a step of the work. */
export interface PageGroupLink {
  readonly id: string;
  readonly title: string;
  /** The slug of the page that shows it, if there is one. */
  readonly page?: string;
  /** The element on this page to scroll to. */
  readonly anchor?: string;
  readonly done: boolean;
}

/** Pages that belong together although they are in different phases. */
export interface PageGroup {
  /** The slug of its main page. */
  readonly id: string;
  /** The slugs of all its pages, with the main page first. A page can be in several groups. */
  readonly pages: readonly string[];
  readonly state: PageState;
  /** What is missing, in a few words each, with the first thing to do at the start. */
  readonly missing?: readonly string[];
  readonly links: readonly PageGroupLink[];
}

export interface PageGrouping {
  /** The name of the choice to show the pages like this, such as "By customer". */
  readonly label: string;
  readonly groups: readonly PageGroup[];
}

export interface AlignmentPolicy {
  readonly phaseFlow?: readonly PlaybookPhaseFlowEdge[];
  readonly templateDependencies?: readonly PlaybookTemplateDependency[];
  readonly settleRules?: readonly DeclarativeSettleRule[];
  readonly computeExtraEdges?: (
    ctx: AlignmentEdgeContext,
  ) => readonly ArtifactEdge[];
  readonly evaluateAlignment?: (
    ctx: AlignmentEvalContext,
  ) => Readonly<Record<string, PageState>>;
  /** Groups pages across phases. */
  readonly groupPages?: (ctx: AlignmentEvalContext) => PageGrouping;
  /** The slugs of the pages that the user can archive although they are not settled. */
  readonly listAddablePages?: (ctx: AlignmentEvalContext) => readonly string[];
}
