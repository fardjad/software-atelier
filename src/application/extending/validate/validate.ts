/** Checks an initiative with the rules of Core, of its Playbook, and of its extensions. */
import {
  evaluateValidation,
  extractMermaidBlocks,
  missingPlaybook,
  type ValidationReport,
} from "../../../model/index.ts";
import type { ValidatedContent } from "./ports/content.ts";
import type { DiagramSyntaxValidator } from "./ports/diagram-validator.ts";
import type { ValidationPlaybooks } from "./ports/playbooks.ts";

export type { DiagramSyntaxValidator } from "./ports/diagram-validator.ts";

export class Validate {
  readonly #content: ValidatedContent;
  readonly #playbooks: ValidationPlaybooks;
  readonly #diagrams: DiagramSyntaxValidator | undefined;

  constructor(ports: {
    readonly content: ValidatedContent;
    readonly playbooks: ValidationPlaybooks;
    /** Without it, the syntax of diagrams is not checked. */
    readonly diagrams: DiagramSyntaxValidator | undefined;
  }) {
    this.#content = ports.content;
    this.#playbooks = ports.playbooks;
    this.#diagrams = ports.diagrams;
  }

  async validateInitiative(): Promise<ValidationReport> {
    const snap = await this.#content.snapshot();
    const mermaidBlocks = extractMermaidBlocks(snap.pages);
    const mermaidFailures =
      this.#diagrams && mermaidBlocks.length > 0
        ? await this.#diagrams.validateMermaidBlocks(mermaidBlocks)
        : [];

    return evaluateValidation({
      ...missingPlaybook(snap.initiative, snap.playbook),
      workspaceWarnings: snap.validation.issues.filter(
        (issue) =>
          issue.foundBy === "core" && issue.code === "unfinished-change",
      ),
      pages: snap.pages,
      templates: snap.templates,
      playbook: snap.playbook,
      records: snap.records,
      collections: this.#playbooks.activeCollections(snap.playbook.id),
      comments: snap.comments,
      runningCommentIds: new Set(
        snap.signals
          .flatMap((s) => s.tasks)
          .filter((t) => t.status === "running")
          .flatMap((t) => {
            const ids: string[] = [];
            if (t.origin?.kind === "comment") ids.push(t.origin.id);
            if (typeof t.metadata?.commentId === "string") {
              ids.push(t.metadata.commentId);
            }
            return ids;
          }),
      ),
      iterations: snap.iterations,
      mermaidFailures,
      playbookValidators: this.#playbooks.validators(snap.playbook.id),
      roles: this.#playbooks.roles(snap.playbook.id),
    });
  }
}
