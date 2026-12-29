/** Runs an operation of Core, of the Playbook, or of an extension. */
import type { OperationResult } from "../../../model/index.ts";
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
      return operation.run(input as Readonly<Record<string, unknown>>, {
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
          const result = await this.#content.applyChangeSet(changes);
          if (claimId) {
            const ids = result.saved.map((s) => s.id);
            await this.#signals.noteChanged(claimId, ids);
          }
          return result;
        },
        sendTask: (item) => this.#signals.sendTask(item),
        listTasks: () => this.#signals.listTasks(),
        noteSaved: (origin, ids) => this.#signals.noteSaved(origin, ids),
        noteAligned: (origin, aligned) =>
          this.#signals.noteAligned(origin, aligned),
        reconcile: (alignments) => this.#content.reconcileWith(alignments),
      });
    });
  }
}
