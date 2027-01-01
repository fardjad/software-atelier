import { type ActorRef, authoredBy } from "../access/index.ts";
import type { Page, PageState, PhaseId } from "./initiative.ts";
import type { SignalAction } from "./signal-actions.ts";

/**
 * Core only knows the universal fallback page type `"note"`.
 * All methodology-specific template IDs are declared by Playbooks and Extensions.
 */
export type CorePageType = "note";

export type PageType = CorePageType | (string & {});

/**
 * Core ships only 2 page blocks (`guidance-banner` and `markdown-sections`).
 * All other blocks are registered by Playbooks and Extensions via the public client registry.
 */
export type CoreTemplateBlockKind = "guidance-banner" | "markdown-sections";

export type TemplateBlockKind = CoreTemplateBlockKind | (string & {});

/**
 * Controls how a template participates in automatic phase-flow dependency edges.
 */
export type TemplatePhaseFlowMode = "auto" | "explicit-only";

/**
 * Controls whether settled pages of this template leave their phase with an iteration or remain living.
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

export interface PageTemplate {
  readonly id: PageType;
  readonly label: string;
  readonly description: string;
  readonly defaultPhase: PhaseId;
  readonly defaultSlug: string;
  readonly defaultOrder: number;
  /** Optional slug of a parent page, so child templates nest cleanly under a section parent in the sidebar tree. */
  readonly defaultParentSlug?: string;
  /** The slugs of pages that a starting page of this template builds on, if they are there. */
  readonly defaultDependsOn?: readonly string[];
  readonly defaultTitle: string;
  readonly defaultSummary: string;
  readonly guidance: string;
  readonly initialBody: string;
  /** Whether a new initiative automatically gets one page of this template. */
  readonly autoScaffold: boolean;
  /** Optional phase-flow participation override (defaults to `"auto"`). */
  readonly phaseFlow?: TemplatePhaseFlowMode;
  /** Optional iteration archive behavior (defaults to `"archive-on-close"`). */
  readonly archivePolicy?: TemplateArchivePolicy;
  readonly blocks: readonly TemplateBlockKind[];
  readonly actions: readonly TemplateActionSpec[];
  readonly capabilities: TemplateCapabilities;
  /** Which Playbook or extension it is from. Atelier sets this. One of Core has none. */
  readonly playbook?: string;
}

export const FALLBACK_NOTE_TEMPLATE: PageTemplate = {
  id: "note",
  label: "Note",
  description: "A page for notes, experiments, or references.",
  defaultPhase: "default",
  defaultSlug: "note",
  defaultOrder: 100,
  defaultTitle: "Working Note",
  defaultSummary: "A working note.",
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
};

/**
 * Merges base Playbook templates with Extension-defined custom templates.
 * Custom templates with the same `id` override the base definition; new IDs extend the set.
 */
export function mergePageTemplates(
  baseTemplates: readonly PageTemplate[],
  customTemplates: readonly PageTemplate[] = [],
): readonly PageTemplate[] {
  const byId = new Map<string, PageTemplate>();
  for (const tpl of baseTemplates) {
    byId.set(tpl.id, tpl);
  }
  for (const custom of customTemplates) {
    byId.set(custom.id, custom);
  }
  return Array.from(byId.values()).sort(
    (a, b) => a.defaultOrder - b.defaultOrder || a.id.localeCompare(b.id),
  );
}

export function resolvePageTemplate(
  pageType: PageType,
  templates: readonly PageTemplate[],
): PageTemplate {
  return (
    templates.find((t) => t.id === pageType) ??
    templates.find((t) => t.id === "note") ??
    FALLBACK_NOTE_TEMPLATE
  );
}

/** The page that a new initiative or a new phase starts with. */
export function startingPage(
  tpl: PageTemplate,
  existing: ReadonlySet<string>,
  updatedAt: string,
  actor?: ActorRef,
): Page {
  const dependsOn = tpl.defaultDependsOn?.filter((slug) => existing.has(slug));
  return {
    slug: tpl.defaultSlug,
    phase: tpl.defaultPhase,
    pageType: tpl.id,
    order: tpl.defaultOrder,
    ...(tpl.defaultParentSlug ? { parentSlug: tpl.defaultParentSlug } : {}),
    ...(dependsOn?.length ? { dependsOn } : {}),
    title: tpl.defaultTitle,
    summary: tpl.defaultSummary,
    body: tpl.initialBody,
    updatedAt,
    ...authoredBy(actor, null),
  };
}

/** Whether nobody has written the page yet: it is empty, or still has the text of its template. */
export function isUnwritten(
  { body, pageType }: Pick<Page, "body" | "pageType">,
  templates: readonly PageTemplate[],
): boolean {
  const text = body.trim();
  // A new page without a template only has its title.
  if (!text || /^# .*$/.test(text)) return true;
  return text === resolvePageTemplate(pageType, templates).initialBody.trim();
}

/** Whether pages of this type always stay in their phase when an iteration is closed. */
export const staysInPhase = (
  { pageType }: Pick<Page, "pageType">,
  templates: readonly PageTemplate[],
): boolean =>
  (resolvePageTemplate(pageType, templates).archivePolicy ??
    "archive-on-close") !== "archive-on-close";

/** The settled pages that can go into an iteration. Some page types always stay. */
export function listArchivablePages({
  pages,
  pageStates,
  templates,
}: {
  readonly pages: readonly Page[];
  readonly pageStates: Readonly<Record<string, PageState>>;
  readonly templates: readonly PageTemplate[];
}): readonly Page[] {
  return pages.filter(
    (p) => pageStates[p.slug] === "settled" && !staysInPhase(p, templates),
  );
}
