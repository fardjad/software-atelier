import {
  type CommentTarget,
  PHASE_CATALOG,
  type PhaseId,
} from "./workspace.ts";

export type SignalMode = "single" | "batch";

export type SignalTarget = "workspace" | "self-dev";

export type SignalAction =
  | "comment"
  | "batch-comments"
  | "answer-question"
  | "grill"
  | "fetch-source"
  | "update-downstream"
  | "execute-plan"
  | "fix-machinery"
  | "self-dev-edit";

export interface SignalItem {
  readonly action: SignalAction;
  readonly phase?: PhaseId;
  readonly target?: CommentTarget;
  readonly message: string;
  readonly metadata?: Readonly<Record<string, unknown>>;
}

export interface Signal {
  readonly id: string;
  readonly mode: SignalMode;
  readonly signalTarget: SignalTarget;
  readonly items: readonly SignalItem[];
  readonly status: "pending" | "acknowledged" | "completed";
  readonly createdAt: string;
  readonly acknowledgedAt?: string;
  readonly completedAt?: string;
  readonly agentSummary?: string;
}

export type GrillScope =
  | {
      readonly kind: "page";
      readonly slug: string;
      readonly title: string;
      readonly phase: PhaseId;
      readonly docType: string;
    }
  | {
      readonly kind: "phase-cover";
      readonly phase: PhaseId;
      readonly phaseLabel?: string;
    }
  | {
      readonly kind: "initiative-overview";
      readonly initiativeId: string;
      readonly title: string;
    }
  | {
      readonly kind: "impact-report";
      readonly initiativeTitle: string;
    }
  | {
      readonly kind: "artifact";
      readonly phase: PhaseId;
      readonly section: string;
      readonly sectionLabel: string;
    };

export interface BuiltGrillSignal {
  readonly tooltip: string;
  readonly item: SignalItem;
}

/**
 * Builds the `grill` signal for the currently viewed page.
 * Grilling a phase cover page grills the entire phase; grilling any specific page grills that page.
 */
export function buildGrillSignal(scope: GrillScope): BuiltGrillSignal {
  switch (scope.kind) {
    case "page": {
      const phaseLabel = PHASE_CATALOG[scope.phase].label;
      return {
        tooltip: `Grill "${scope.title}" to surface hidden assumptions, gaps, and edge cases`,
        item: {
          action: "grill",
          phase: scope.phase,
          target: {
            kind: "page",
            id: scope.slug,
            label: scope.title,
          },
          message: `Grill the page "${scope.title}" (${scope.slug}) in phase "${phaseLabel}" to surface hidden assumptions, contradictions, gaps, and edge cases.`,
          metadata: {
            scope: "page",
            pageSlug: scope.slug,
            docType: scope.docType,
          },
        },
      };
    }

    case "phase-cover": {
      const phaseLabel = scope.phaseLabel ?? PHASE_CATALOG[scope.phase].label;
      return {
        tooltip: `Grill the "${phaseLabel}" phase cover page (grills the entire phase)`,
        item: {
          action: "grill",
          phase: scope.phase,
          target: {
            kind: "page",
            id: scope.phase,
            label: phaseLabel,
          },
          message: `Grill the "${phaseLabel}" phase to surface hidden assumptions and edge cases.`,
          metadata: {
            scope: "phase",
            phase: scope.phase,
          },
        },
      };
    }

    case "initiative-overview":
      return {
        tooltip: `Grill the "${scope.title}" initiative overview`,
        item: {
          action: "grill",
          target: {
            kind: "page",
            id: scope.initiativeId,
            label: scope.title,
          },
          message: `Grill the "${scope.title}" initiative overview to surface hidden assumptions, cross-phase gaps, and unresolved risks.`,
          metadata: {
            scope: "initiative",
            initiativeId: scope.initiativeId,
          },
        },
      };

    case "impact-report":
      return {
        tooltip: "Grill the Impact Report to challenge metrics and evidence",
        item: {
          action: "grill",
          target: {
            kind: "page",
            id: "impact-report",
            label: "Impact Report",
          },
          message: `Grill the Impact Report for "${scope.initiativeTitle}" to challenge evidence quality, missing measures, and validation verdicts.`,
          metadata: {
            scope: "impact-report",
          },
        },
      };

    case "artifact": {
      const phaseLabel = PHASE_CATALOG[scope.phase].label;
      return {
        tooltip: `Grill "${scope.sectionLabel}" in ${phaseLabel}`,
        item: {
          action: "grill",
          phase: scope.phase,
          target: {
            kind: "page",
            id: `${scope.phase}:${scope.section}`,
            label: `${phaseLabel} · ${scope.sectionLabel}`,
          },
          message: `Grill the "${scope.sectionLabel}" view in phase "${phaseLabel}" to surface hidden assumptions, missing coverage, and edge cases.`,
          metadata: {
            scope: "artifact",
            phase: scope.phase,
            section: scope.section,
          },
        },
      };
    }
  }
}
