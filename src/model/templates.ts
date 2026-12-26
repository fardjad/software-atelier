import type { SignalAction } from "./signals.ts";
import type { PhaseId } from "./workspace.ts";

/**
 * Core only knows the universal fallback `"note"` document type.
 * All methodology-specific template IDs are declared by Playbooks and Extensions.
 */
export type CoreDocumentType = "note";
export type DocumentType = CoreDocumentType | (string & {});

/**
 * Core ships only 2 document page blocks (`guidance-banner` and `markdown-sections`).
 * All other blocks are registered by Playbooks and Extensions via the public client registry.
 */
export type CoreTemplateBlockKind = "guidance-banner" | "markdown-sections";
export type TemplateBlockKind = CoreTemplateBlockKind | (string & {});

/**
 * Controls how a template participates in automatic phase-flow dependency edges.
 */
export type TemplatePhaseFlowMode = "auto" | "explicit-only";

/**
 * Controls whether settled pages of this template archive on iteration close or remain living.
 */
export type TemplateArchivePolicy = "archive-on-close" | "keep-living";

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
  /** Optional iteration archive behavior (defaults to `"archive-on-close"`). */
  readonly archivePolicy?: TemplateArchivePolicy;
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
  defaultPhase: "default",
  defaultSlug: "note",
  defaultOrder: 100,
  defaultTitle: "Working Note",
  defaultSummary: "Collaborative working note.",
  guidance: "",
  initialBody: "## Overview\n\nCapture context, notes, or spike findings here.",
  autoScaffold: false,
  archivePolicy: "archive-on-close",
  blocks: ["markdown-sections"],
  actions: [],
  capabilities: {
    editableMarkdown: true,
    sectionComments: true,
  },
  source: "builtin",
};

/**
 * Merges base Playbook templates with Extension-defined custom templates.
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
