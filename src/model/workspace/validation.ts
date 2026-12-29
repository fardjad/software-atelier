export type ValidationSeverity = "error" | "warning";

export type ValidationCategory =
  "page" | "record" | "reference" | "template" | "comment" | (string & {});

export type CoreValidationCode =
  | "page-invalid-slug"
  | "comment-orphaned-target"
  | "comment-lost-text"
  | "page-duplicate-slug"
  | "page-empty-title"
  | "page-empty-body"
  | "page-invalid-phase"
  | "page-unknown-template"
  | "page-missing-parent"
  | "page-parent-cycle"
  | "page-missing-dependency"
  | "page-dependency-cycle"
  | "page-unclosed-code-fence"
  | "page-broken-link"
  | "mermaid-syntax"
  | "mermaid-broken-link"
  | "unfinished-change";

export type ValidationCode = CoreValidationCode | (string & {});

export interface ValidationIssue {
  readonly severity: ValidationSeverity;
  readonly category: ValidationCategory;
  readonly code: ValidationCode;
  readonly artifactId: string;
  readonly location: string;
  readonly message: string;
  readonly suggestion?: string;
}

/** An issue in a report, which also says whose rule found it. */
export interface FoundIssue extends ValidationIssue {
  /** `core`, or the id of a Playbook or an extension. */
  readonly foundBy: string;
}

export interface ExtractedMermaidBlock {
  readonly sourceId: string;
  readonly artifactId: string;
  readonly location: string;
  readonly source: string;
}

export interface MermaidParseFailure {
  readonly artifactId: string;
  readonly location: string;
  readonly message: string;
}

export interface ValidationSummary {
  readonly pageCount: number;
  readonly recordCount: number;
  readonly inlineMermaidCount: number;
  readonly errorCount: number;
  readonly warningCount: number;
}

export interface ValidationReport {
  readonly valid: boolean;
  readonly checkedAt: string;
  readonly summary: ValidationSummary;
  readonly issues: readonly FoundIssue[];
}
