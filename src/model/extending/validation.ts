import type { RoleCatalog } from "../agents/index.ts";
import { type Comment, checkComments } from "../signals/index.ts";
import {
  type CollectionRecordsMap,
  type CollectionSpec,
  checkPages,
  type FoundIssue,
  type Initiative,
  type Iteration,
  type MermaidParseFailure,
  type Page,
  type PageTemplate,
  type ValidationIssue,
  type ValidationReport,
} from "../workspace/index.ts";
import type { Playbook } from "./playbook.ts";

export type PlaybookValidator = (
  input: ValidationInput,
) => readonly ValidationIssue[];

export interface OwnedValidator {
  readonly playbook: string;
  readonly validate: PlaybookValidator;
}

/** Tells validation that `playbook` only stands in for one that is not loaded. */
export function missingPlaybook(
  initiative: Pick<Initiative, "playbookId">,
  playbook: Pick<Playbook, "id">,
): Pick<ValidationInput, "missingPlaybookId"> {
  return initiative.playbookId && initiative.playbookId !== playbook.id
    ? { missingPlaybookId: initiative.playbookId }
    : {};
}

export interface ValidationInput {
  /** Local workspace warnings that apply across initiatives. */
  readonly workspaceWarnings?: readonly ValidationIssue[];
  /** Set when the Playbook of the initiative could not be loaded. */
  readonly missingPlaybookId?: string;
  readonly pages: readonly Page[];
  readonly templates: readonly PageTemplate[];
  readonly playbook?: Playbook;
  readonly records?: CollectionRecordsMap;
  readonly collections?: readonly CollectionSpec[];
  readonly comments?: readonly Comment[];
  /** Comment IDs whose task is currently running (excluded from lost-text warnings). */
  readonly runningCommentIds?: ReadonlySet<string>;
  /** Closed iterations, so that a validator can tell finished content from missing content. */
  readonly iterations?: readonly Iteration[];
  readonly mermaidFailures?: readonly MermaidParseFailure[];
  /** The rules of the Playbook and of its extensions. */
  readonly playbookValidators?: readonly OwnedValidator[];
  /** The agents of the initiative. */
  readonly roles?: RoleCatalog;
}

/**
 * Pure Core workspace validator.
 * Checks universal page integrity, links, cycles, orphan comments, Mermaid syntax,
 * and invokes any registered Playbook validators.
 */
export function evaluateValidation(
  input: ValidationInput,
  checkedAt = new Date().toISOString(),
): ValidationReport {
  const issues: ValidationIssue[] = [...(input.workspaceWarnings ?? [])];
  if (input.missingPlaybookId) {
    // Every other rule comes from the Playbook, so checking them would only add noise.
    return {
      valid: false,
      checkedAt,
      summary: {
        pageCount: input.pages.length,
        recordCount: Object.values(input.records ?? {}).flat().length,
        inlineMermaidCount: 0,
        errorCount: 1,
        warningCount: input.workspaceWarnings?.length ?? 0,
      },
      issues: [
        ...(input.workspaceWarnings ?? []).map((issue) => ({
          ...issue,
          foundBy: "core",
        })),
        {
          severity: "error",
          category: "playbook",
          code: "playbook-not-loaded",
          foundBy: "core",
          artifactId: "config",
          location: "config",
          message: `The Playbook "${input.missingPlaybookId}" is not loaded, so this initiative can only be read.`,
          suggestion:
            "Fix the extension that provides this Playbook, then open the initiative again.",
        },
      ],
    };
  }

  const checked = checkPages(input);
  issues.push(...checked.issues);
  const { inlineMermaidCount } = checked;

  issues.push(...checkComments(input));

  // Mermaid parser failures reported by infrastructure validator
  for (const fail of input.mermaidFailures ?? []) {
    issues.push({
      severity: "error",
      category: "page",
      code: "mermaid-syntax",
      artifactId: fail.artifactId,
      location: fail.location,
      message: `Mermaid syntax error: ${fail.message}`,
    });
  }

  // Playbook / Extension validators
  const found: FoundIssue[] = [
    ...issues.map((issue) => ({ ...issue, foundBy: "core" })),
    ...(input.playbookValidators ?? []).flatMap(({ playbook, validate }) =>
      validate(input).map((issue) => ({ ...issue, foundBy: playbook })),
    ),
  ];

  const recordCount = Object.values(input.records ?? {}).reduce(
    (sum, list) => sum + list.length,
    0,
  );
  const errorCount = found.filter((i) => i.severity === "error").length;
  const warningCount = found.filter((i) => i.severity === "warning").length;

  return {
    valid: errorCount === 0,
    checkedAt,
    summary: {
      pageCount: input.pages.length,
      recordCount,
      inlineMermaidCount,
      errorCount,
      warningCount,
    },
    issues: found,
  };
}
