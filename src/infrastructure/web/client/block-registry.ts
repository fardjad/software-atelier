import type { ReactNode } from "react";
import type {
  ArchivedIteration,
  ArchivedIterationPage,
  CollectionRecord,
  CollectionRecordsMap,
  Comment,
  CommentTarget,
  DocumentTemplate,
  EvaluatedImpactReport,
  PageDocument,
  PhaseId,
  Playbook,
  PlaybookPhase,
  Signal,
} from "../../../model/index.ts";
import type { ClientSnapshot } from "./api.ts";

export interface CustomBlockRenderProps {
  readonly blockId: string;
  readonly page: PageDocument;
  readonly template: DocumentTemplate;
  readonly snapshot: ClientSnapshot;
  readonly comments: readonly Comment[];
  readonly onSelectTarget: (target: CommentTarget) => void;
  readonly onFocusComment?: (commentId: string) => void;
  readonly onNavigatePage?: (slug: string) => void;
  readonly onNavigateView?: (viewId: string, anchor?: string) => void;
  readonly onReload: () => void;
}

export type CustomBlockRenderer = (props: CustomBlockRenderProps) => ReactNode;

export interface InlineEmbedRenderProps {
  readonly kind: string;
  readonly id: string;
  readonly snapshot?: ClientSnapshot;
  readonly comments: readonly Comment[];
  readonly onSelectTarget?: (target: CommentTarget) => void;
  readonly onNavigatePage?: (slug: string) => void;
}

export type InlineEmbedRenderer = (props: InlineEmbedRenderProps) => ReactNode;

export interface SidebarViewRenderProps {
  readonly viewId: string;
  readonly snapshot: ClientSnapshot;
  readonly records: readonly CollectionRecord[];
  readonly comments: readonly Comment[];
  readonly onSelectTarget: (target: CommentTarget) => void;
  readonly onFocusComment?: (commentId: string) => void;
  readonly onNavigatePage: (slug: string) => void;
  readonly onReload: () => void;
}

export interface SidebarViewSpec {
  readonly id: string;
  readonly label: string;
  /** Optional phase ID to nest this view under a specific phase in the outline instead of the top-level Playbook Views section. */
  readonly phase?: PhaseId;
  /** Optional per-phase dynamic visibility & badge count (return null to omit from that phase). */
  readonly phaseBadgeCount?: (
    phase: PhaseId,
    snapshot: ClientSnapshot,
  ) => number | null;
  readonly collection?: string;
  readonly order?: number;
  readonly badgeCount?: (snapshot: ClientSnapshot) => number;
  readonly render: (props: SidebarViewRenderProps) => ReactNode;
}

export interface PlaybookPageStatusProps {
  readonly page: PageDocument;
  readonly snapshot: ClientSnapshot;
  readonly onOpenView: ((viewId: string, anchor: string) => void) | undefined;
  readonly onReload: () => void;
}

export interface PlaybookViewsSpec {
  readonly initiativeHome?: (props: {
    readonly snapshot: ClientSnapshot;
    readonly onOpenPhase: (phase: PhaseId) => void;
    readonly onOpenPage: (slug: string) => void;
    readonly onOpenView: (viewId: string) => void;
    readonly onOpenImpact: () => void;
    readonly onOpenArchive: () => void;
    readonly onReload: () => void;
  }) => ReactNode;
  readonly phaseCover?: (props: {
    readonly phase: PlaybookPhase;
    readonly snapshot: ClientSnapshot;
    readonly pages: readonly PageDocument[];
    readonly onOpenPage: (slug: string) => void;
    readonly onNewPage: () => void;
    readonly onOpenView: (viewId: string) => void;
    readonly onReload: () => void;
  }) => ReactNode;
  readonly impactView?: (props: {
    readonly report: EvaluatedImpactReport;
    readonly snapshot: ClientSnapshot;
    readonly onReload: () => void;
  }) => ReactNode;
  readonly archiveStageExtras?: (props: {
    readonly iteration: ArchivedIteration;
    readonly phaseId: PhaseId;
    readonly records: CollectionRecordsMap;
    readonly playbook: Playbook;
    readonly allPages: readonly ArchivedIterationPage[];
    readonly hoveredKey: string | null;
    readonly hoveredPage: ArchivedIterationPage | null;
    readonly onHover: (
      key: string | null,
      linkedPageSlugs?: readonly string[],
    ) => void;
  }) => ReactNode;
  /** Optional Playbook-specific right-click context actions for phases and pages in the sidebar outline. */
  readonly contextActions?: (ctx: {
    readonly scope:
      | {
          readonly kind: "phase";
          readonly phase: PhaseId;
          readonly label: string;
        }
      | { readonly kind: "page"; readonly page: PageDocument };
    readonly snapshot: ClientSnapshot;
    readonly onReload: () => void;
    /** Shows a dialog until it calls `close`. */
    readonly openDialog: (render: (close: () => void) => ReactNode) => void;
  }) => readonly PlaybookContextAction[];
  /** What the Playbook has to say about a page. It appears above the text of each page. */
  readonly pageStatus?: (props: PlaybookPageStatusProps) => ReactNode;
  /** Optional Playbook-specific activity bar label formatter for custom signal actions. */
  readonly formatSignalLabel?: (signal: Signal) => string | null;
}

export interface PlaybookContextAction {
  readonly id: string;
  readonly label: string;
  readonly icon?: ReactNode;
  readonly danger?: boolean;
  readonly onSelect: () => void | Promise<void>;
}

export interface WorkspaceClientExtension {
  readonly id?: string;
  readonly playbookId?: string;
  readonly blocks?: Readonly<Record<string, CustomBlockRenderer>>;
  readonly inlineEmbeds?: Readonly<Record<string, InlineEmbedRenderer>>;
  readonly sidebarViews?: readonly SidebarViewSpec[];
  readonly views?: PlaybookViewsSpec;
}

const blockRegistry = new Map<string, CustomBlockRenderer>();
const inlineEmbedRegistry = new Map<string, InlineEmbedRenderer>();
const sidebarViewRegistry = new Map<string, SidebarViewSpec>();
const playbookViewsRegistry = new Map<string, PlaybookViewsSpec>();

export function registerCustomBlocks(
  blocks: Readonly<Record<string, CustomBlockRenderer>>,
): void {
  for (const [id, renderer] of Object.entries(blocks)) {
    blockRegistry.set(id, renderer);
  }
}

export const registerBlocks = registerCustomBlocks;

export function resolveCustomBlock(
  blockId: string,
): CustomBlockRenderer | undefined {
  return blockRegistry.get(blockId);
}

export function listRegisteredCustomBlocks(): readonly string[] {
  return Array.from(blockRegistry.keys()).sort();
}

export function registerInlineEmbed(
  kind: string,
  renderer: InlineEmbedRenderer,
): void {
  inlineEmbedRegistry.set(kind, renderer);
}

export function resolveInlineEmbed(
  kind: string,
): InlineEmbedRenderer | undefined {
  return inlineEmbedRegistry.get(kind);
}

export function listRegisteredInlineEmbeds(): readonly string[] {
  return Array.from(inlineEmbedRegistry.keys()).sort();
}

export function registerSidebarViews(views: readonly SidebarViewSpec[]): void {
  for (const v of views) {
    sidebarViewRegistry.set(v.id, v);
  }
}

export function listRegisteredSidebarViews(): readonly SidebarViewSpec[] {
  return Array.from(sidebarViewRegistry.values()).sort(
    (a, b) => (a.order ?? 100) - (b.order ?? 100) || a.id.localeCompare(b.id),
  );
}

export function resolveSidebarView(id: string): SidebarViewSpec | undefined {
  return sidebarViewRegistry.get(id);
}

export function registerPlaybookViews(
  playbookId: string,
  views: PlaybookViewsSpec,
): void {
  const prev = playbookViewsRegistry.get(playbookId) ?? {};
  playbookViewsRegistry.set(playbookId, { ...prev, ...views });
}

export function resolvePlaybookViews(
  playbookId: string,
): PlaybookViewsSpec | undefined {
  return playbookViewsRegistry.get(playbookId);
}

export function registerPlaybookClient(ext: WorkspaceClientExtension): void {
  if (ext.blocks) registerCustomBlocks(ext.blocks);
  if (ext.inlineEmbeds) {
    for (const [kind, fn] of Object.entries(ext.inlineEmbeds)) {
      registerInlineEmbed(kind, fn);
    }
  }
  if (ext.sidebarViews) registerSidebarViews(ext.sidebarViews);
  const targetPlaybookId = ext.playbookId ?? ext.id;
  if (ext.views && targetPlaybookId) {
    registerPlaybookViews(targetPlaybookId, ext.views);
  }
}

/**
 * Builds the namespaced backend API URL for a Playbook or Extension: `/api/ext/<namespace>/<path>`.
 */
export function extensionApiUrl(namespace: string, path: string): string {
  const cleanPath = path.replace(/^\/+/, "");
  return cleanPath
    ? `/api/ext/${namespace}/${cleanPath}`
    : `/api/ext/${namespace}`;
}
