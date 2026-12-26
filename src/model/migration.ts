import type { CollectionRecordsMap } from "./collections.ts";
import type {
  Playbook,
  PlaybookBundle,
  PlaybookMigrationStep,
} from "./playbook.ts";
import type { DocumentTemplate } from "./templates.ts";
import type {
  ValidationIssue,
  WorkspaceValidationReport,
} from "./validation.ts";
import type {
  ArchivedIteration,
  PageDocument,
  PhaseId,
  WorkspaceConfig,
} from "./workspace.ts";

export type MigrationKind = "deterministic" | "llm-assisted";

export type DeterministicMigrationAction = {
  readonly op: "prune-invalid-phases";
  readonly invalidPhases: readonly string[];
  readonly nextEnabledPhases: readonly PhaseId[];
};

export interface MigrationItem {
  readonly id: string;
  readonly kind: MigrationKind;
  readonly artifactId: string;
  readonly summary: string;
  readonly reason: string;
  readonly playbookStepId?: string;
  readonly action?: DeterministicMigrationAction;
  readonly llmGuidance?: string;
}

export interface MigrationPlan {
  readonly workspaceId: string;
  readonly playbookId: string;
  readonly fromVersion: string;
  readonly toVersion: string;
  readonly deterministic: readonly MigrationItem[];
  readonly llmAssisted: readonly MigrationItem[];
  readonly totalCount: number;
  readonly llmPrompt: string | null;
}

export interface MigrationSnapshotInput {
  readonly config: WorkspaceConfig;
  readonly pages: readonly PageDocument[];
  readonly templates: readonly DocumentTemplate[];
  readonly iterations?: readonly ArchivedIteration[];
  readonly records?: CollectionRecordsMap;
}

/**
 * Simple semver comparison (`a < b` -> negative, `a === b` -> 0, `a > b` -> positive).
 */
export function compareVersions(a: string | undefined, b: string): number {
  const parse = (v: string | undefined): [number, number, number] => {
    const clean = (v ?? "0.0.0").replace(/^v/i, "").split("-")[0] ?? "0.0.0";
    const parts = clean.split(".").map((n) => Number.parseInt(n, 10) || 0);
    return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0];
  };
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export function selectPendingPlaybookMigrations(
  currentVersion: string | undefined,
  bundle: Pick<PlaybookBundle, "manifest" | "migrations">,
): readonly PlaybookMigrationStep[] {
  const steps = bundle.migrations ?? [];
  return steps.filter(
    (step) =>
      compareVersions(currentVersion, step.toVersion) < 0 &&
      compareVersions(step.toVersion, bundle.manifest.version) <= 0,
  );
}

/**
 * Pure Core migration planner.
 * Combines Core container checks (pruning unknown phases from enabledPhases, surfacing unknown
 * template/validation errors) with the active Playbook's versioned MigrationPolicy steps.
 */
export function planWorkspaceMigration(
  snapshot: MigrationSnapshotInput,
  validation: WorkspaceValidationReport,
  playbook: Playbook,
  bundleMigrations: readonly PlaybookMigrationStep[] = [],
): MigrationPlan {
  const deterministic: MigrationItem[] = [];
  const llmAssisted: MigrationItem[] = [];

  const validPhaseIds = new Set(playbook.phases.map((p) => p.id));
  const rawPhases = snapshot.config.enabledPhases;
  const invalidPhases = rawPhases.filter((p) => !validPhaseIds.has(p));
  if (invalidPhases.length > 0 && validPhaseIds.size > 0) {
    const nextEnabledPhases = rawPhases.filter((p) => validPhaseIds.has(p));
    deterministic.push({
      id: "mig-prune-invalid-phases",
      kind: "deterministic",
      artifactId: "config",
      summary: `Prune removed phases (${invalidPhases.join(", ")}) from config.enabledPhases`,
      reason: `Phases [${invalidPhases.join(", ")}] are not declared by playbook "${playbook.id}".`,
      action: {
        op: "prune-invalid-phases",
        invalidPhases,
        nextEnabledPhases,
      },
    });
  }

  // Playbook-declared versioned migration steps (storage-agnostic)
  const pendingSteps = selectPendingPlaybookMigrations(
    snapshot.config.playbookVersion,
    { manifest: playbook, migrations: bundleMigrations },
  );
  const evalCtx = {
    config: snapshot.config,
    pages: snapshot.pages,
    iterations: snapshot.iterations ?? [],
    records: snapshot.records ?? {},
  };

  for (const step of pendingSteps) {
    if (step.applies && !step.applies(evalCtx)) continue;
    if (step.kind === "deterministic") {
      deterministic.push({
        id: `pb-mig-${step.id}`,
        kind: "deterministic",
        artifactId: `playbook:${playbook.id}`,
        summary: step.summary,
        reason: `Playbook "${playbook.id}" upgrade ${snapshot.config.playbookVersion ?? "0.0.0"} -> ${step.toVersion}`,
        playbookStepId: step.id,
      });
    } else {
      const prompt = step.llmPrompt?.(evalCtx) ?? step.summary;
      if (prompt) {
        llmAssisted.push({
          id: `pb-mig-${step.id}`,
          kind: "llm-assisted",
          artifactId: `playbook:${playbook.id}`,
          summary: step.summary,
          reason: `Playbook "${playbook.id}" semantic upgrade to ${step.toVersion}`,
          playbookStepId: step.id,
          llmGuidance: prompt,
        });
      }
    }
  }

  // Surface remaining validation issues that need semantic/LLM fixes
  const handledIssues = (issue: ValidationIssue): boolean =>
    issue.code === "page-unknown-template" ||
    issue.code === "page-invalid-phase" ||
    issue.code === "page-broken-link";

  for (const issue of validation.issues) {
    if (!handledIssues(issue)) continue;
    llmAssisted.push({
      id: `mig-val-${issue.code}-${issue.artifactId}`,
      kind: "llm-assisted",
      artifactId: issue.artifactId,
      summary: issue.message,
      reason: `Validation issue (${issue.code}) under playbook "${playbook.id}" v${playbook.version}`,
      llmGuidance: issue.suggestion ?? issue.message,
    });
  }

  const llmPrompt =
    llmAssisted.length > 0
      ? [
          `Migrate workspace "${snapshot.config.title}" to Playbook "${playbook.id}" v${playbook.version}.`,
          `Address these ${llmAssisted.length} semantic migration item(s) using the uniform Atelier CLI (patch-page / upsert-page / record):`,
          ...llmAssisted.map(
            (item, idx) =>
              `${idx + 1}. [${item.artifactId}] ${item.summary} — ${item.llmGuidance ?? item.reason}`,
          ),
          "Run `atelier validate --strict` after applying upgrades.",
        ].join("\n")
      : null;

  return {
    workspaceId: snapshot.config.id,
    playbookId: playbook.id,
    fromVersion: snapshot.config.playbookVersion ?? "0.0.0",
    toVersion: playbook.version,
    deterministic,
    llmAssisted,
    totalCount: deterministic.length + llmAssisted.length,
    llmPrompt,
  };
}
