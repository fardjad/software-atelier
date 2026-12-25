import type { Playbook } from "./playbook.ts";
import type { DocumentTemplate, DocumentType } from "./templates.ts";
import type { WorkspaceValidationReport } from "./validation.ts";
import {
  ALL_PHASES,
  type PageDocument,
  type PhaseId,
  type WorkspaceConfig,
} from "./workspace.ts";

export type MigrationKind = "deterministic" | "llm-assisted";

export type DeterministicMigrationAction =
  | {
      readonly op: "prune-invalid-phases";
      readonly invalidPhases: readonly string[];
      readonly nextEnabledPhases: readonly PhaseId[];
    }
  | {
      readonly op: "remap-page-phase";
      readonly slug: string;
      readonly fromPhase: string;
      readonly toPhase: PhaseId;
    }
  | {
      readonly op: "remap-page-doctype";
      readonly slug: string;
      readonly fromDocType: string;
      readonly toDocType: DocumentType;
    };

export interface MigrationItem {
  readonly id: string;
  readonly kind: MigrationKind;
  readonly artifactId: string;
  readonly summary: string;
  readonly reason: string;
  readonly action?: DeterministicMigrationAction;
  readonly llmGuidance?: string;
}

export interface MigrationPlan {
  readonly workspaceId: string;
  readonly playbookId: string;
  readonly deterministic: readonly MigrationItem[];
  readonly llmAssisted: readonly MigrationItem[];
  readonly totalCount: number;
  readonly llmPrompt: string | null;
}

const VALID_PHASE_SET = new Set<string>(ALL_PHASES);

const LEGACY_PHASE_MAP: Readonly<Record<string, PhaseId>> = {
  report: "plan",
  iterate: "plan",
};

const LEGACY_DOCTYPE_MAP: Readonly<Record<string, DocumentType>> = {
  "build-report": "note",
  "hypothesis-dashboard": "note",
};

/**
 * Pure planner that inspects a workspace snapshot and validation report against the active
 * playbook/templates and splits required migrations into deterministic auto-fixes vs.
 * semantic LLM-assisted upgrades.
 */
export interface MigrationSnapshotInput {
  readonly config: WorkspaceConfig;
  readonly pages: readonly PageDocument[];
  readonly templates: readonly DocumentTemplate[];
}

export function planWorkspaceMigration(
  snapshot: MigrationSnapshotInput,
  validation: WorkspaceValidationReport,
  playbook: Playbook,
): MigrationPlan {
  const deterministic: MigrationItem[] = [];
  const llmAssisted: MigrationItem[] = [];
  const knownTemplates = new Set(snapshot.templates.map((t) => t.id));

  // 1. Prune invalid/removed phases from workspace.enabledPhases
  const rawPhases = snapshot.config.enabledPhases as readonly string[];
  const invalidPhases = rawPhases.filter((p) => !VALID_PHASE_SET.has(p));
  if (invalidPhases.length > 0) {
    const nextEnabledPhases = rawPhases.filter((p): p is PhaseId =>
      VALID_PHASE_SET.has(p),
    );
    for (const req of playbook.requiredPhases ?? []) {
      if (!nextEnabledPhases.includes(req)) nextEnabledPhases.push(req);
    }
    deterministic.push({
      id: "mig-config-phases",
      kind: "deterministic",
      artifactId: "workspace",
      summary: `Remove unsupported phase(s) [${invalidPhases.join(", ")}] from workspace config`,
      reason: `Enabled phases must belong to [${ALL_PHASES.join(", ")}].`,
      action: {
        op: "prune-invalid-phases",
        invalidPhases,
        nextEnabledPhases,
      },
    });
  }

  // 2. Remap pages with removed/invalid phases or unknown docTypes
  for (const page of snapshot.pages) {
    const phaseStr = page.phase as string;
    if (!VALID_PHASE_SET.has(phaseStr)) {
      const targetPhase = LEGACY_PHASE_MAP[phaseStr] ?? "plan";
      deterministic.push({
        id: `mig-phase-${page.slug}`,
        kind: "deterministic",
        artifactId: `page:${page.slug}`,
        summary: `Move page "${page.slug}" from removed phase "${phaseStr}" to "${targetPhase}"`,
        reason: `Phase "${phaseStr}" is no longer part of the core phase set.`,
        action: {
          op: "remap-page-phase",
          slug: page.slug,
          fromPhase: phaseStr,
          toPhase: targetPhase,
        },
      });
    }

    if (!knownTemplates.has(page.docType)) {
      const targetDocType = LEGACY_DOCTYPE_MAP[page.docType] ?? "note";
      deterministic.push({
        id: `mig-doctype-${page.slug}`,
        kind: "deterministic",
        artifactId: `page:${page.slug}`,
        summary: `Remap page "${page.slug}" from unknown template "${page.docType}" to "${targetDocType}"`,
        reason: `Template "${page.docType}" is not registered in the active playbook or workspace templates.`,
        action: {
          op: "remap-page-doctype",
          slug: page.slug,
          fromDocType: page.docType,
          toDocType: targetDocType,
        },
      });
    }
  }

  // 3. Surface non-deterministic validation issues (broken links, diagram syntax, cycles, etc.) for LLM-assisted migration
  const deterministicCodes = new Set([
    "page-invalid-phase",
    "page-unknown-template",
  ]);
  for (const issue of validation.issues) {
    if (deterministicCodes.has(issue.code)) continue;
    llmAssisted.push({
      id: `mig-llm-${issue.code}-${issue.artifactId}`,
      kind: "llm-assisted",
      artifactId: issue.artifactId,
      summary: issue.message,
      reason: `Validation ${issue.severity} (${issue.code}) requires semantic judgment to migrate safely.`,
      llmGuidance:
        issue.suggestion ??
        `Inspect ${issue.location} and update it via the atelier CLI so \`atelier validate --strict\` passes.`,
    });
  }

  const llmPrompt =
    llmAssisted.length > 0
      ? [
          `Migrate the Atelier workspace (${snapshot.config.id}) by resolving the following semantic/structural items that cannot be auto-migrated deterministically:`,
          ...llmAssisted.map(
            (item, idx) =>
              `${idx + 1}. [${item.artifactId}] ${item.summary}${item.llmGuidance ? ` — ${item.llmGuidance}` : ""}`,
          ),
          "",
          "Use `atelier` CLI subcommands (`upsert-page`, `upsert-diagram`, `upsert-template`, `delete-page`, etc.) and finish by running `atelier validate --strict`.",
        ].join("\n")
      : null;

  return {
    workspaceId: snapshot.config.id,
    playbookId: snapshot.config.playbookId,
    deterministic,
    llmAssisted,
    totalCount: deterministic.length + llmAssisted.length,
    llmPrompt,
  };
}
