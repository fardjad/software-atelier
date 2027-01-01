import type { PermissionName } from "../access/index.ts";
import type { NewTask, Task, TaskOrigin } from "../signals/index.ts";
import type {
  ArtifactId,
  ChangeSetContext,
  OperationResult,
} from "../workspace/index.ts";

/** A JSON Schema that describes the input or the result of an operation. */
export type JsonSchema = Readonly<Record<string, unknown>>;

export interface OperationContext extends ChangeSetContext {
  /** Reconciles each artifact with the listed upstreams, and with nothing else. */
  readonly reconcile: (
    alignments: Readonly<Record<ArtifactId, readonly ArtifactId[]>>,
  ) => Promise<void>;
  /**
   * Asks for more work. False if its origin already has an unfinished task. Whoever runs the
   * operation sends it, and an agent together with whoever sent its own task. If the operation
   * only goes on with work, pass the origin of that work as `follows`. The task then comes from
   * whoever sent that, and the agent needs no right to send work.
   */
  readonly sendTask: (task: NewTask, follows?: TaskOrigin) => Promise<boolean>;
  /** The tasks of this initiative, also finished ones, in the order in which they were sent. */
  readonly listTasks: () => Promise<readonly Task[]>;
  /**
   * Adds to `aligned` of the unfinished task of this origin: pages that the operation reconciled,
   * each with the fingerprint of what it reconciled them with. Without such a task, nothing is
   * recorded.
   */
  readonly noteAligned: (
    origin: TaskOrigin,
    aligned: Readonly<Record<ArtifactId, string>>,
  ) => Promise<void>;
  /**
   * Adds what the operation saved to `changed` of the unfinished task of this origin, whoever
   * runs the operation. Without such a task, nothing is recorded.
   */
  readonly noteSaved: (
    origin: TaskOrigin,
    ids: readonly ArtifactId[],
  ) => Promise<void>;
}

/** What a result says about where an operation is from. One of Core has no `playbook`. */
export type OwnedOperation = Operation & { readonly playbook?: string };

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
  /**
   * What somebody needs to run it: a permission of Core, or a short name from `access` of the
   * same Playbook or extension. Without it, `send-work`.
   */
  readonly permission?: PermissionName;
  /**
   * The collections that it writes as part of its own work, and `phases` for the enabled phases
   * of the initiative. Then it can save them also for somebody without `write`. It counts only
   * together with `permission`.
   */
  readonly saves?: readonly string[];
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
