import type { ArtifactId } from "./artifact-graph.ts";
import type { CollectionRecordsMap } from "./collections.ts";
import type { InitiativeDriftReport } from "./drift.ts";
import type { Initiative, Iteration, Page, PhaseId } from "./initiative.ts";
import type { MarkdownPatchHunk } from "./markdown-patch.ts";
import type { PageTemplate, PageType } from "./templates.ts";
import type { ValidationReport } from "./validation.ts";

/** What an operation can read. It never receives file paths. */
export interface OperationState {
  readonly initiative: Initiative;
  readonly pages: readonly Page[];
  readonly records: CollectionRecordsMap;
  readonly drift: InitiativeDriftReport;
  readonly validation: ValidationReport;
  readonly iterations: readonly Iteration[];
  /** The types of pages, also those that an extension added or replaced. */
  readonly templates: readonly PageTemplate[];
}

/** A page to change or add. Fields that are left out keep their value. */
export interface PageEdit {
  readonly slug: string;
  /** The revision the caller read. Required if the page exists. */
  readonly revision?: string;
  readonly patches?: readonly MarkdownPatchHunk[];
  readonly body?: string;
  readonly title?: string;
  readonly summary?: string;
  readonly phase?: PhaseId;
  readonly pageType?: PageType;
  readonly order?: number;
  readonly parentSlug?: string | null;
  readonly dependsOn?: readonly string[];
}

/** A record to change or add. */
export interface RecordEdit {
  readonly collection: string;
  readonly id: string;
  /** The revision the caller read. Required if the record exists. */
  readonly revision?: string;
  /** Replaces everything. */
  readonly data?: Readonly<Record<string, unknown>>;
  /** Changes only these fields. */
  readonly set?: Readonly<Record<string, unknown>>;
}

export interface ChangeSet {
  readonly pages?: readonly PageEdit[];
  readonly records?: readonly RecordEdit[];
}

export interface ChangeSetResult {
  /** If this is not empty, nothing was saved. */
  readonly conflicts: readonly OperationConflict[];
  readonly saved: readonly {
    readonly id: ArtifactId;
    readonly revision: string;
  }[];
}

/** A reason why an operation changed nothing. */
export interface OperationConflict {
  /** What the conflict is about, such as `page:roles`. */
  readonly on: string;
  readonly reason: string;
  /** The stored revision, if the caller used an older one. */
  readonly currentRevision?: string;
}

export interface OperationResult {
  /** What the operation checked before it changed anything. */
  readonly checked: readonly string[];
  /** If this is not empty, nothing was changed. */
  readonly conflicts: readonly OperationConflict[];
  /** Matches `output` of the operation. */
  readonly data?: Readonly<Record<string, unknown>>;
}

/** Where a change was made. `agent` is a built-in agent, which never speaks for the user. */
export type ChangeOrigin = "browser" | "cli" | "agent";

/** The part of the context of an operation that reads and saves. */
export interface ChangeSetContext {
  /** Reads the initiative as it is now, including changes this operation made. */
  readonly read: () => Promise<OperationState>;
  /** Checks and prepares every edit before it saves the first one. */
  readonly applyChangeSet: (changes: ChangeSet) => Promise<ChangeSetResult>;
}
