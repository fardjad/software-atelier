/** Runs an operation of Core, of the Playbook, or of an extension. */
import {
  type OperationResult,
  pageArtifactId,
  recordArtifactId,
} from "../../../model/index.ts";
import type { OperationClaims } from "./ports/claims.ts";
import type { OperationContent, OperationSignals } from "./ports/context.ts";
import type { OperationHost } from "./ports/host.ts";
import type { InitiativeOperations } from "./ports/operations.ts";

export class RunOperation {
  readonly #host: OperationHost;
  readonly #claims: OperationClaims;
  readonly #operations: InitiativeOperations;
  readonly #content: OperationContent;
  readonly #signals: OperationSignals;

  constructor(ports: {
    readonly host: OperationHost;
    readonly claims: OperationClaims;
    readonly operations: InitiativeOperations;
    readonly content: OperationContent;
    readonly signals: OperationSignals;
  }) {
    this.#host = ports.host;
    this.#claims = ports.claims;
    this.#operations = ports.operations;
    this.#content = ports.content;
    this.#signals = ports.signals;
  }

  /**
   * Runs an operation while nobody else can change the workspace. An agent passes its claim, and
   * can change nothing once its work was withdrawn.
   */
  async runOperation(
    name: string,
    input: unknown,
    claimId?: string,
  ): Promise<OperationResult> {
    return this.#host.change(async () => {
      if (claimId) await this.#claims.assertHeld(claimId);
      const operations = await this.#operations.listOperations();
      const operation = operations.find((op) => op.name === name);
      if (!operation) {
        throw new Error(
          `There is no operation named "${name}" here. Available: ${operations.map((op) => op.name).join(", ") || "none"}.`,
        );
      }
      if (typeof input !== "object" || input === null || Array.isArray(input)) {
        throw new Error("The input of an operation must be a JSON object.");
      }
      const { permission, saves } = operation;
      const run = () =>
        operation.run(input as Readonly<Record<string, unknown>>, {
          read: async () => {
            const snap = await this.#content.snapshot();
            return {
              initiative: snap.initiative,
              pages: snap.pages,
              records: snap.records,
              drift: snap.drift,
              validation: snap.validation,
              iterations: snap.iterations,
              templates: snap.templates,
            };
          },
          applyChangeSet: async (changes) => {
            const { pages = [], records = [] } = changes;
            this.#host.checkSaveOf([
              ...pages.map((p) => pageArtifactId(p.slug)),
              ...records.map((r) => recordArtifactId(r.collection, r.id)),
            ]);
            const result = await this.#content.applyChangeSet(changes);
            if (claimId) {
              const ids = result.saved.map((s) => s.id);
              await this.#signals.noteChanged(claimId, ids);
            }
            return result;
          },
          sendTask: (task, follows) => this.#signals.sendTask(task, follows),
          listTasks: () => this.#signals.listTasks(),
          noteSaved: (origin, ids) => this.#signals.noteSaved(origin, ids),
          noteAligned: (origin, aligned) =>
            this.#signals.noteAligned(origin, aligned),
          reconcile: async (alignments) => {
            this.#host.checkSaveOf(Object.keys(alignments));
            await this.#content.reconcileWith(alignments);
          },
        });
      return this.#host.withSaves((permission && saves) || [], run);
    });
  }
}
