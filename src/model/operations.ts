import type { CollectionRecordsMap } from "./collections.ts";
import type { InitiativeDriftReport } from "./dependencies.ts";
import type { WorkspaceValidationReport } from "./validation.ts";
import type {
  ArchivedIteration,
  PageDocument,
  WorkspaceConfig,
} from "./workspace.ts";

/** A JSON Schema that describes the input or the result of an operation. */
export type JsonSchema = Readonly<Record<string, unknown>>;

/** What an operation can read. It never receives file paths. */
export interface OperationState {
  readonly config: WorkspaceConfig;
  readonly pages: readonly PageDocument[];
  readonly records: CollectionRecordsMap;
  readonly drift: InitiativeDriftReport;
  readonly validation: WorkspaceValidationReport;
  readonly iterations: readonly ArchivedIteration[];
}

export interface OperationContext {
  /** Reads the initiative as it is now, including changes this operation made. */
  readonly read: () => Promise<OperationState>;
}

/** A reason why an operation changed nothing. */
export interface OperationConflict {
  /** What the conflict is about, such as `page:roles`. */
  readonly on: string;
  readonly reason: string;
  /** The stored revision, if the caller used an outdated one. */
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
}
