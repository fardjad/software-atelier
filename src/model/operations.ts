import type { CollectionRecordsMap } from "./collections.ts";
import type { ArtifactId, InitiativeDriftReport } from "./dependencies.ts";
import type { Initiative, Iteration, Page, PhaseId } from "./initiative.ts";
import type { MarkdownPatchHunk } from "./markdown-patch.ts";
import type { NewTask, Task, TaskSource } from "./tasks.ts";
import type { PageTemplate, PageType } from "./templates.ts";
import type { ValidationReport } from "./validation.ts";

/** A JSON Schema that describes the input or the result of an operation. */
export type JsonSchema = Readonly<Record<string, unknown>>;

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

export interface OperationContext {
  /** Reads the initiative as it is now, including changes this operation made. */
  readonly read: () => Promise<OperationState>;
  /** Checks and prepares every edit before it saves the first one. */
  readonly applyChangeSet: (changes: ChangeSet) => Promise<ChangeSetResult>;
  /** Reconciles each artifact with the listed upstreams, and with nothing else. */
  readonly reconcile: (
    alignments: Readonly<Record<ArtifactId, readonly ArtifactId[]>>,
  ) => Promise<void>;
  /** Asks for more work. False if its source already has an unfinished task. */
  readonly sendTask: (task: NewTask) => Promise<boolean>;
  /** The tasks of this initiative, also finished ones, in the order in which they were sent. */
  readonly listTasks: () => Promise<readonly Task[]>;
  /**
   * Adds to `aligned` of the unfinished task of this source: pages that the operation reconciled,
   * each with the fingerprint of what it reconciled them with. Without such a task, nothing is
   * recorded.
   */
  readonly noteAligned: (
    source: TaskSource,
    aligned: Readonly<Record<ArtifactId, string>>,
  ) => Promise<void>;
  /**
   * Adds what the operation saved to `changed` of the unfinished task of this source, whoever
   * runs the operation. Without such a task, nothing is recorded.
   */
  readonly noteSaved: (
    source: TaskSource,
    ids: readonly ArtifactId[],
  ) => Promise<void>;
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

/**
 * Something an agent can do in one call instead of several. It is ordinary code that never calls
 * a model: the agent supplies every decision and every sentence.
 */
/** What a result says about where an operation is from. One of Core has no `playbook`. */
export type OwnedOperation = Operation & { readonly playbook?: string };

export interface Operation {
  /** Lowercase words joined with hyphens. It has to be unique among all operations. */
  readonly name: string;
  readonly description: string;
  readonly input: JsonSchema;
  readonly output: JsonSchema;
  /** Checks the input itself. Runs while no other change can be made to the workspace. */
  readonly run: (
    input: Readonly<Record<string, unknown>>,
    ctx: OperationContext,
  ) => Promise<OperationResult>;
  /**
   * The result as text, which the CLI prints. It is only asked without conflicts. Without it, the
   * CLI prints the JSON. `operationText` is the standard form.
   */
  readonly text?: (result: OperationResult) => string;
}
