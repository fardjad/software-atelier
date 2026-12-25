import type { SignalAction } from "./signals.ts";
import type { DocumentStatus, PhaseId } from "./workspace.ts";

export type BuiltinDocumentType =
  | "problem-brief"
  | "hypotheses-measures"
  | "decision-log"
  | "c4-architecture"
  | "c4-view"
  | "domain-model"
  | "domain-entity"
  | "architecture-boundaries"
  | "ports-and-adapters"
  | "layer-responsibility"
  | "adr-index"
  | "adr-record"
  | "executable-plan"
  | "note";

export type DocumentType = BuiltinDocumentType | (string & {});

/**
 * Built-in interactive blocks that any core Playbook template can enable inside a document view.
 */
export type BuiltinTemplateBlockKind =
  | "markdown-sections"
  | "guidance-banner"
  | "discovery-input"
  | "decisions-ledger"
  | "diagrams-canvas"
  | "glossary-table"
  | "executable-plan-spec"
  | "codebase-explorer"
  | "phase-questions";

/**
 * Built-in block kinds plus open string IDs contributed by workspace extensions
 * (registered under `<workspace>/extensions/`).
 */
export type TemplateBlockKind = BuiltinTemplateBlockKind | (string & {});

/**
 * Controls how a template participates in automatic phase-flow dependency edges.
 * - `"auto"` (default): root documents participate in standard Discover -> Discuss -> Model -> Plan -> Report edges.
 * - `"explicit-only"`: document only links via explicit `dependsOn`, `parentSlug`, and inline Markdown references.
 */
export type TemplatePhaseFlowMode = "auto" | "explicit-only";

export interface TemplateActionSpec {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
  readonly signalAction: SignalAction;
  readonly prompt: string;
  readonly style?: "primary" | "secondary";
}

export interface TemplateCapabilities {
  readonly editableMarkdown: boolean;
  readonly sectionComments: boolean;
  readonly statusTransitions: readonly DocumentStatus[];
}

export interface DocumentTemplate {
  readonly id: DocumentType;
  readonly label: string;
  readonly description: string;
  readonly defaultPhase: PhaseId;
  readonly defaultSlug: string;
  readonly defaultOrder: number;
  /** Optional parent document slug so child templates nest cleanly under a section parent in the sidebar tree. */
  readonly defaultParentSlug?: string;
  readonly defaultTitle: string;
  readonly defaultSummary: string;
  readonly guidance: string;
  readonly initialBody: string;
  /** Whether a fresh workspace automatically scaffolds one document of this template. */
  readonly autoScaffold: boolean;
  /** Optional phase-flow participation override (defaults to `"auto"`). */
  readonly phaseFlow?: TemplatePhaseFlowMode;
  readonly blocks: readonly TemplateBlockKind[];
  readonly actions: readonly TemplateActionSpec[];
  readonly capabilities: TemplateCapabilities;
  readonly source: "builtin" | "custom";
}

export const FALLBACK_NOTE_TEMPLATE: DocumentTemplate = {
  id: "note",
  label: "Freeform Note",
  description:
    "General collaborative Markdown document for working notes, spikes, or references.",
  defaultPhase: "discover",
  defaultSlug: "note",
  defaultOrder: 100,
  defaultTitle: "Working Note",
  defaultSummary: "Collaborative working note.",
  guidance: "",
  initialBody: "## Overview\n\nCapture context, notes, or spike findings here.",
  autoScaffold: false,
  blocks: ["markdown-sections"],
  actions: [],
  capabilities: {
    editableMarkdown: true,
    sectionComments: true,
    statusTransitions: ["seed", "draft", "review", "approved", "stale"],
  },
  source: "builtin",
};

/**
 * Merges base Playbook templates with workspace-defined custom templates.
 * Custom templates with the same `id` override the base definition; new IDs extend the set.
 */
export function mergeDocumentTemplates(
  baseTemplates: readonly DocumentTemplate[],
  customTemplates: readonly DocumentTemplate[] = [],
): readonly DocumentTemplate[] {
  const byId = new Map<string, DocumentTemplate>();
  for (const tpl of baseTemplates) {
    byId.set(tpl.id, tpl);
  }
  for (const custom of customTemplates) {
    byId.set(custom.id, { ...custom, source: "custom" });
  }
  return Array.from(byId.values()).sort(
    (a, b) => a.defaultOrder - b.defaultOrder || a.id.localeCompare(b.id),
  );
}

export function resolveDocumentTemplate(
  docType: DocumentType,
  templates: readonly DocumentTemplate[],
): DocumentTemplate {
  return (
    templates.find((t) => t.id === docType) ??
    templates.find((t) => t.id === "note") ??
    FALLBACK_NOTE_TEMPLATE
  );
}
