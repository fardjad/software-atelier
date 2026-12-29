import {
  Archive,
  BarChart3,
  BookOpen,
  Briefcase,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Circle,
  CircleCheck,
  CircleDashed,
  CircleDot,
  FileText,
  Folder,
  FolderOpen,
  GitMerge,
  GripVertical,
  Layers,
  MessageCircleQuestion,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
import {
  type DragEvent,
  type MouseEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  type DocsExplorerReport,
  type DocsTreeNode,
  evaluatePhaseCompletion,
  listIterationPages,
  localNameOf,
  type Page,
  type PageGrouping,
  type PageGroupLink,
  type PageState,
  type PhaseId,
  type PlaybookPhase,
} from "../../../model/index.ts";
import type { PhaseViewTarget } from "../../shared/navigation.ts";
import { AgentsNav } from "../agents/AgentsNav.tsx";
import { type ClientSnapshot, isStaticReadOnlyMode } from "../api.ts";
import { addressInInitiative, openAddress } from "../browser-address.ts";
import {
  listSidebarViews,
  type PlaybookContextAction,
  resolvePlaybookViews,
  type SidebarViewSpec,
} from "../extending/block-registry.ts";
import { readUiState, usePersistedState, writeUiState } from "../ui-storage.ts";
import { PAGE_STATE_HELP } from "./HoverTip.tsx";

export interface PhaseOutlineProps {
  readonly snapshot: ClientSnapshot;
  readonly activePhase: PhaseId;
  readonly activeView: PhaseViewTarget;
  readonly docsReport?: DocsExplorerReport | null;
  readonly collapsed?: boolean;
  readonly onSelectView: (view: PhaseViewTarget, phase?: PhaseId) => void;
  readonly onNewPage: (phase: PhaseId, parentSlug?: string) => void;
  readonly onEnablePhase: (phase: PhaseId) => void;
  readonly onRemovePhase: (phase: PhaseId) => void;
  readonly onDeletePage: (slug: string) => void;
  readonly onMovePage?: (input: {
    readonly slug: string;
    readonly phase: PhaseId;
    readonly parentSlug?: string | null;
    readonly position: number;
  }) => void;
  readonly getContextActions?: (
    scope:
      | {
          readonly kind: "phase";
          readonly phase: PhaseId;
          readonly label: string;
        }
      | { readonly kind: "page"; readonly page: Page },
  ) => readonly PlaybookContextAction[];
  readonly onReconcilePhase?: (phase: PhaseId) => void;
  readonly onReconcilePage?: (slug: string) => void;
  readonly onBatchMerge?: (pages: readonly string[]) => void;
  readonly onBatchDelete?: (input: {
    readonly pages: readonly string[];
    readonly phases: readonly PhaseId[];
  }) => void;
  readonly onSwitchInitiative: (id: string) => void;
  readonly onCreateInitiative: () => void;
  readonly onDeleteInitiative: (id: string) => void;
}

interface OutlineNode {
  readonly id: string;
  readonly phase: PhaseId;
  readonly label: string;
  readonly target?: PhaseViewTarget;
  readonly badge?: string;
  readonly badgePositive?: boolean;
  readonly badgeWarning?: boolean;
  /** A `group` is a folder of the grouping, and a `link` is something in it that is no page. */
  readonly kind: "phase" | "page" | "view" | "group" | "link";
  /** A line below the label, such as what is missing first in a group. */
  readonly note?: string;
  readonly link?: PageGroupLink;
  readonly children?: readonly OutlineNode[];
}

type DropPosition = "before" | "inside" | "after";

const pageOf = (node: OutlineNode): string | null =>
  node.kind === "page" && node.target?.kind === "page"
    ? node.target.slug
    : null;

/** Whether one of these pages, or one below them, waits for the user. */
export const holdsWaiting = (
  nodes: readonly OutlineNode[],
  waiting: ReadonlySet<string>,
): boolean =>
  nodes.some(
    (node) =>
      waiting.has(pageOf(node) ?? "") ||
      holdsWaiting(node.children ?? [], waiting),
  );

/** Says that a page waits for the user, or that one in a folded part of the outline does. */
function WaitingMark({ label }: { readonly label: string }) {
  return (
    <span role="img" aria-label={label} title={label}>
      <MessageCircleQuestion
        className="h-3.5 w-3.5"
        style={{ color: "var(--warn-text)" }}
      />
    </span>
  );
}

interface DropHint {
  readonly targetId: string;
  readonly position: DropPosition;
}

interface SidebarContextMenuItem {
  readonly label: string;
  readonly icon?: ReactNode;
  readonly danger?: boolean;
  readonly onSelect: () => void;
}

export function buildPhaseChildren(
  snapshot: ClientSnapshot,
  phase: PhaseId,
  phaseViews: readonly SidebarViewSpec[],
): readonly OutlineNode[] {
  const children: OutlineNode[] = [];
  const firstViews: OutlineNode[] = [];
  const pages = snapshot.pages.filter((p) => p.phase === phase);
  const pageBySlug = new Map(pages.map((p) => [p.slug, p]));
  const childrenByParent = new Map<string, Page[]>();
  const rootPages: Page[] = [];

  for (const p of pages) {
    if (
      p.parentSlug &&
      p.parentSlug !== p.slug &&
      pageBySlug.has(p.parentSlug)
    ) {
      const list = childrenByParent.get(p.parentSlug) ?? [];
      list.push(p);
      childrenByParent.set(p.parentSlug, list);
    } else {
      rootPages.push(p);
    }
  }

  const sortPages = (list: readonly Page[]) =>
    [...list].sort((a, b) => a.order - b.order || a.slug.localeCompare(b.slug));

  const driftedIds = new Set(
    (snapshot.drift?.nodes ?? []).filter((n) => n.drifted).map((n) => n.id),
  );

  const buildPageNode = (p: Page): OutlineNode => {
    const subPages = sortPages(childrenByParent.get(p.slug) ?? []);
    const state = snapshot.pageStates?.[p.slug] ?? "open";
    const isDrifted = driftedIds.has(`page:${p.slug}`);
    return {
      id: `page-${p.slug}`,
      phase,
      label: p.title,
      target: { kind: "page", slug: p.slug },
      badge: isDrifted ? "open" : state,
      badgePositive: !isDrifted && state === "settled",
      badgeWarning: isDrifted || state === "open",
      kind: "page",
      ...(subPages.length > 0 ? { children: subPages.map(buildPageNode) } : {}),
    };
  };

  for (const p of sortPages(rootPages)) {
    children.push(buildPageNode(p));
  }

  for (const view of phaseViews) {
    const dynamicCount = view.phaseBadgeCount?.(phase, snapshot);
    if (view.phaseBadgeCount && dynamicCount === null) continue;
    const count =
      dynamicCount !== undefined && dynamicCount !== null
        ? dynamicCount
        : view.badgeCount
          ? view.badgeCount(snapshot)
          : view.collection
            ? (snapshot.records[view.collection]?.length ?? 0)
            : undefined;
    (view.first ? firstViews : children).push({
      id: `view-${phase}-${view.id}`,
      phase,
      label: view.label,
      target: { kind: "sidebar-view", viewId: view.id },
      ...(count !== undefined ? { badge: String(count) } : {}),
      kind: "view",
    });
  }

  return [...firstViews, ...children];
}

const groupNodeId = (id: string) => `group-${id}`;
const OTHER_PAGES = groupNodeId("");

/**
 * The pages by the groups of the Playbook, and the pages without a group last. The views of the
 * phases are around them, so that they can still be reached.
 */
export function buildGroupNodes(
  { groups }: PageGrouping,
  snapshot: Pick<ClientSnapshot, "pages" | "pageStates">,
  phaseNodes: readonly OutlineNode[],
  firstViewIds: ReadonlySet<string>,
): readonly OutlineNode[] {
  const bySlug = new Map(snapshot.pages.map((p) => [p.slug, p]));
  const pageNode = (slug: string, parent: string): readonly OutlineNode[] => {
    const page = bySlug.get(slug);
    if (!page) return [];
    return [
      {
        // A page can be in several groups.
        id: `${parent}-page-${slug}`,
        phase: page.phase,
        label: page.title,
        target: { kind: "page", slug },
        badge: snapshot.pageStates[slug] ?? "open",
        kind: "page",
      },
    ];
  };

  const groupNodes = groups.flatMap((group): readonly OutlineNode[] => {
    const id = groupNodeId(group.id);
    const [main, ...others] = group.pages;
    const [node] = main === undefined ? [] : pageNode(main, id);
    if (!node) return [];
    const children = [
      ...others.flatMap((slug) => pageNode(slug, id)),
      ...group.links.map(
        (link): OutlineNode => ({
          id: `${id}-link-${link.id}`,
          phase: node.phase,
          label: link.title,
          kind: "link",
          link,
        }),
      ),
    ];
    return [
      {
        ...node,
        id,
        badge: group.state,
        ...(group.gap ? { note: group.gap } : {}),
        ...(children.length > 0 ? { children } : {}),
      },
    ];
  });

  const grouped = new Set(groups.flatMap((g) => g.pages));
  const others = phaseNodes.flatMap(({ phase }) =>
    snapshot.pages
      .filter((p) => p.phase === phase && !grouped.has(p.slug))
      .sort((a, b) => a.order - b.order || a.slug.localeCompare(b.slug))
      .flatMap((p) => pageNode(p.slug, OTHER_PAGES)),
  );

  // Some views are in several phases, each time with the number for that phase.
  const views = new Map<string, OutlineNode>();
  for (const node of phaseNodes.flatMap((n) => n.children ?? [])) {
    if (node.target?.kind !== "sidebar-view") continue;
    const { viewId } = node.target;
    const known = views.get(viewId);
    views.set(
      viewId,
      known
        ? { ...known, badge: String(Number(known.badge) + Number(node.badge)) }
        : node,
    );
  }
  const viewNodes = (first: boolean) =>
    [...views]
      .filter(([id]) => firstViewIds.has(id) === first)
      .map(([, n]) => n);

  return [
    ...viewNodes(true),
    ...groupNodes,
    ...(others.length > 0
      ? [
          {
            id: OTHER_PAGES,
            phase: others[0]?.phase ?? "",
            label: "Other pages",
            kind: "group" as const,
            children: others,
          },
        ]
      : []),
    ...viewNodes(false),
  ];
}

/** The part of a list between two entries. An entry can be there twice, so the closest ones count. */
export function rangeBetween(
  keys: readonly string[],
  from: string,
  to: string,
): readonly string[] | null {
  const placesOf = (key: string) =>
    keys.flatMap((k, i) => (k === key ? [i] : []));
  const pairs = placesOf(from).flatMap((a) =>
    placesOf(to).map((b) => [Math.min(a, b), Math.max(a, b)] as const),
  );
  const [closest] = pairs.sort((x, y) => x[1] - x[0] - (y[1] - y[0]));
  return closest ? keys.slice(closest[0], closest[1] + 1) : null;
}

function isNodeActive(node: OutlineNode, activeView: PhaseViewTarget): boolean {
  if (!node.target) return false;
  if (node.target.kind === "phase-cover" && activeView.kind === "phase-cover") {
    return node.target.phase === activeView.phase;
  }
  if (node.target.kind === "page" && activeView.kind === "page") {
    return node.target.slug === activeView.slug;
  }
  if (
    node.target.kind === "sidebar-view" &&
    activeView.kind === "sidebar-view"
  ) {
    return node.target.viewId === activeView.viewId;
  }
  return false;
}

function OutlineRow({
  node,
  depth,
  activeView,
  requiredPhases,
  waitingPages,
  selectionMode,
  selectedKeys,
  onToggleSelection,
  collapsedNodes,
  onToggle,
  onSelect,
  onNewPage,
  onRemovePhase,
  onDeletePage,
  onContextMenuNode,
  canDrag,
  draggingSlug,
  dropHint,
  canDropOnNode,
  onDragStartPage,
  onDragOverNode,
  onDropOnNode,
  onDragEndPage,
}: {
  readonly node: OutlineNode;
  readonly depth: number;
  readonly activeView: PhaseViewTarget;
  readonly requiredPhases: ReadonlySet<PhaseId>;
  readonly waitingPages: ReadonlySet<string>;
  readonly selectionMode: boolean;
  readonly selectedKeys: ReadonlySet<string>;
  readonly onToggleSelection: (
    key: string,
    modifiers?: { readonly shiftKey?: boolean; readonly multiKey?: boolean },
  ) => void;
  readonly collapsedNodes: ReadonlySet<string>;
  readonly onToggle: (id: string) => void;
  readonly onSelect: (view: PhaseViewTarget, phase: PhaseId) => void;
  readonly onNewPage: (phase: PhaseId, parentSlug?: string) => void;
  readonly onRemovePhase: (phase: PhaseId) => void;
  readonly onDeletePage: (slug: string) => void;
  readonly onContextMenuNode: (e: MouseEvent, node: OutlineNode) => void;
  readonly canDrag: boolean;
  readonly draggingSlug: string | null;
  readonly dropHint: DropHint | null;
  readonly canDropOnNode: (node: OutlineNode) => boolean;
  readonly onDragStartPage: (slug: string) => void;
  readonly onDragOverNode: (node: OutlineNode, position: DropPosition) => void;
  readonly onDropOnNode: (node: OutlineNode, position: DropPosition) => void;
  readonly onDragEndPage: () => void;
}) {
  const hasChildren = Boolean(node.children && node.children.length > 0);
  const isCollapsed = collapsedNodes.has(node.id);
  const isActive = isNodeActive(node, activeView);
  const isPage = node.kind === "page" && node.target?.kind === "page";
  const pageSlug = pageOf(node);
  const waitingLabel = waitingPages.has(pageSlug ?? "")
    ? "Waits for your answer"
    : isCollapsed && holdsWaiting(node.children ?? [], waitingPages)
      ? "A page in here waits for your answer"
      : null;
  const isOptionalPhase =
    node.kind === "phase" && !requiredPhases.has(node.phase);
  const selectableKey = pageSlug
    ? `page:${pageSlug}`
    : isOptionalPhase
      ? `phase:${node.phase}`
      : null;
  const isSelected = Boolean(selectableKey && selectedKeys.has(selectableKey));
  const isDragging = Boolean(pageSlug && draggingSlug === pageSlug);
  const activeDrop =
    dropHint && dropHint.targetId === node.id ? dropHint.position : null;

  const computeDropPosition = (e: DragEvent<HTMLDivElement>): DropPosition => {
    if (node.kind === "phase") return "inside";
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = (e.clientY - rect.top) / Math.max(1, rect.height);
    if (ratio < 0.28) return "before";
    if (ratio > 0.72) return "after";
    return "inside";
  };

  return (
    <div>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: draggable outline tree row with click & context menu */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: inner buttons handle keyboard activation */}
      <div
        draggable={isPage && canDrag}
        onDragStart={(e) => {
          if (!pageSlug) return;
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", pageSlug);
          onDragStartPage(pageSlug);
        }}
        onDragOver={(e) => {
          if (!canDropOnNode(node)) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
          onDragOverNode(node, computeDropPosition(e));
        }}
        onDrop={(e) => {
          if (!canDropOnNode(node)) return;
          e.preventDefault();
          e.stopPropagation();
          onDropOnNode(node, computeDropPosition(e));
        }}
        onDragEnd={onDragEndPage}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          onContextMenuNode(e, node);
        }}
        onClick={(e) => {
          const multiKey = e.metaKey || e.ctrlKey;
          if (selectableKey && (selectionMode || multiKey || e.shiftKey)) {
            e.preventDefault();
            onToggleSelection(selectableKey, {
              shiftKey: e.shiftKey,
              multiKey,
            });
            return;
          }
          if (node.link?.page) {
            const anchor = node.link.anchor ? `#${node.link.anchor}` : "";
            openAddress(
              addressInInitiative(`/pages/${node.link.page}${anchor}`),
            );
          } else if (node.target) {
            onSelect(node.target, node.phase);
          } else if (hasChildren) {
            onToggle(node.id);
          }
        }}
        style={{
          paddingLeft: `${8 + depth * 12}px`,
          ...(isSelected
            ? {
                backgroundColor: "var(--warn-subtle)",
                color: "var(--text-default)",
                boxShadow: "inset 2px 0 0 var(--warn-border)",
              }
            : isActive
              ? {
                  backgroundColor: "var(--accent-subtle)",
                  color: "var(--text-default)",
                  boxShadow: "inset 2px 0 0 var(--accent-bg)",
                }
              : {}),
          ...(activeDrop === "before"
            ? { borderTop: "2px solid var(--accent-bg)" }
            : activeDrop === "after"
              ? { borderBottom: "2px solid var(--accent-bg)" }
              : activeDrop === "inside"
                ? {
                    outline: "1px dashed var(--accent-bg)",
                    backgroundColor: "var(--accent-subtle)",
                  }
                : {}),
          opacity: isDragging ? 0.45 : undefined,
        }}
        className={`group flex cursor-pointer items-center justify-between gap-1 py-1 pr-2 text-xs transition ${
          node.kind === "phase"
            ? isActive
              ? "font-bold"
              : "font-semibold"
            : isActive
              ? "font-semibold"
              : "at-text-support hover:opacity-85"
        }`}
      >
        <div className="flex min-w-0 flex-1 items-center gap-1">
          {selectionMode && selectableKey ? (
            <input
              type="checkbox"
              checked={isSelected}
              onClick={(e) => e.stopPropagation()}
              onChange={() => onToggleSelection(selectableKey)}
              className="h-3.5 w-3.5 shrink-0"
              aria-label={`Select ${node.label}`}
            />
          ) : hasChildren ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggle(node.id);
              }}
              className="at-text-muted flex h-4 w-4 shrink-0 items-center justify-center hover:opacity-100"
              aria-label={
                isCollapsed ? `Expand ${node.label}` : `Collapse ${node.label}`
              }
            >
              {isCollapsed ? (
                <ChevronRight className="h-3 w-3" />
              ) : (
                <ChevronDown className="h-3 w-3" />
              )}
            </button>
          ) : (
            <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center">
              {isPage && canDrag && (
                <GripVertical className="at-text-muted h-3 w-3 opacity-0 transition group-hover:opacity-60" />
              )}
            </span>
          )}

          {node.kind === "phase" || node.kind === "group" ? (
            isCollapsed ? (
              <Folder className="h-3.5 w-3.5 shrink-0 opacity-80" />
            ) : (
              <FolderOpen className="h-3.5 w-3.5 shrink-0 opacity-80" />
            )
          ) : node.kind === "view" ? (
            <Layers
              className="h-3.5 w-3.5 shrink-0"
              style={{ color: "var(--accent-text)" }}
            />
          ) : node.link ? (
            <span
              role="img"
              aria-label={node.link.done ? "Done" : "Not done"}
              className="shrink-0"
            >
              {node.link.done ? (
                <Check className="h-3.5 w-3.5 opacity-70" />
              ) : (
                <CircleDashed className="h-3.5 w-3.5 opacity-70" />
              )}
            </span>
          ) : (
            <FileText className="h-3.5 w-3.5 shrink-0 opacity-70" />
          )}

          <span className="min-w-0">
            <span className="block truncate">{node.label}</span>
            {node.note && (
              <span className="at-text-muted block truncate text-[10px] font-normal">
                {node.note}
              </span>
            )}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {node.kind === "phase" && (
            <button
              type="button"
              title={`New page in ${node.label}`}
              aria-label={`New page in ${node.label}`}
              onClick={(e) => {
                e.stopPropagation();
                onNewPage(node.phase);
              }}
              className="p-0.5 opacity-0 transition hover:opacity-100 group-hover:opacity-70"
            >
              <Plus className="h-3 w-3" />
            </button>
          )}
          {isOptionalPhase && (
            <button
              type="button"
              title={`Hide phase "${node.label}"`}
              aria-label={`Hide phase ${node.label}`}
              onClick={(e) => {
                e.stopPropagation();
                onRemovePhase(node.phase);
              }}
              className="p-0.5 opacity-0 transition hover:opacity-100 group-hover:opacity-60"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          )}
          {pageSlug && (
            <button
              type="button"
              title={`Delete "${node.label}"`}
              aria-label={`Delete ${node.label}`}
              onClick={(e) => {
                e.stopPropagation();
                onDeletePage(pageSlug);
              }}
              className="p-0.5 opacity-0 transition hover:opacity-100 group-hover:opacity-60"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          )}
          {waitingLabel && <WaitingMark label={waitingLabel} />}
          {node.kind === "page" && node.badge ? (
            <PageStateIcon state={node.badge as PageState} />
          ) : (
            node.badge && (
              <span
                className="at-subtle border px-1 py-0.2 font-mono text-[10px]"
                style={
                  node.badgePositive
                    ? {
                        backgroundColor: "var(--positive-subtle)",
                        borderColor: "var(--positive-border)",
                        color: "var(--positive-text)",
                      }
                    : node.badgeWarning
                      ? {
                          backgroundColor: "var(--warn-subtle)",
                          borderColor: "var(--warn-border)",
                          color: "var(--warn-text)",
                        }
                      : undefined
                }
              >
                {node.badge}
              </span>
            )
          )}
        </div>
      </div>

      {hasChildren && !isCollapsed && (
        <div>
          {node.children?.map((child) => (
            <OutlineRow
              key={child.id}
              node={child}
              depth={depth + 1}
              activeView={activeView}
              requiredPhases={requiredPhases}
              waitingPages={waitingPages}
              selectionMode={selectionMode}
              selectedKeys={selectedKeys}
              onToggleSelection={onToggleSelection}
              collapsedNodes={collapsedNodes}
              onToggle={onToggle}
              onSelect={onSelect}
              onNewPage={onNewPage}
              onRemovePhase={onRemovePhase}
              onDeletePage={onDeletePage}
              onContextMenuNode={onContextMenuNode}
              canDrag={canDrag}
              draggingSlug={draggingSlug}
              dropHint={dropHint}
              canDropOnNode={canDropOnNode}
              onDragStartPage={onDragStartPage}
              onDragOverNode={onDragOverNode}
              onDropOnNode={onDropOnNode}
              onDragEndPage={onDragEndPage}
            />
          ))}
        </div>
      )}
    </div>
  );
}

const STATE_ICONS = {
  open: { Icon: CircleDot, color: "var(--warn-text)" },
  aligned: { Icon: Circle, color: "var(--text-muted)" },
  settled: { Icon: CircleCheck, color: "var(--positive-text)" },
} as const;

/** An icon and not a word, because titles need the space in the sidebar. */
function PageStateIcon({ state }: { readonly state: PageState }) {
  const { Icon, color } = STATE_ICONS[state];
  const { heading, body } = PAGE_STATE_HELP[state];
  return (
    <span role="img" aria-label={heading} title={`${heading}: ${body}`}>
      <Icon className="h-3.5 w-3.5" style={{ color }} />
    </span>
  );
}

/** Shows the pages by phase or by the groups of the Playbook, which also names them. */
function GroupingSwitch({
  label,
  isGrouped,
  onChange,
}: {
  readonly label: string;
  readonly isGrouped: boolean;
  readonly onChange: (isGrouped: boolean) => void;
}) {
  return (
    <fieldset
      aria-label="How the sidebar groups pages"
      data-atelier-component="outline-grouping"
      className="flex gap-1 px-2 pb-1"
    >
      {[false, true].map((value) => (
        <button
          key={String(value)}
          type="button"
          aria-pressed={isGrouped === value}
          onClick={() => onChange(value)}
          className={`px-1.5 py-0.5 text-[10px] font-semibold ${
            isGrouped === value ? "at-btn-primary" : "at-btn-secondary"
          }`}
        >
          {value ? label : "By phase"}
        </button>
      ))}
    </fieldset>
  );
}

/** Iterations are finished work, so they start folded. The saved list says which ones are open. */
const UNFOLDED_ITERATIONS = "unfolded-iterations";
const unfoldedIteration = (id: string) => `unfolded-iter-${id}`;

export function PhaseOutline({
  snapshot,
  activePhase,
  activeView,
  docsReport,
  collapsed = false,
  onSelectView,
  onNewPage,
  onEnablePhase,
  onRemovePhase,
  onDeletePage,
  onMovePage,
  getContextActions,
  onReconcilePhase,
  onReconcilePage,
  onBatchMerge,
  onBatchDelete,
  onSwitchInitiative,
  onCreateInitiative,
  onDeleteInitiative,
}: PhaseOutlineProps) {
  const enabledPhases = snapshot.initiative.enabledPhases;
  const requiredPhases = new Set<PhaseId>(
    snapshot.playbook.requiredPhases ?? [],
  );
  const waitingPages = new Set(
    resolvePlaybookViews(snapshot.playbook.id)?.pagesWaitingForUser?.(snapshot),
  );

  const outlineStorageKey = `outline-collapsed:${localNameOf(snapshot.initiative)}`;
  const [collapsedNodes, setCollapsedNodes] = useState<Set<string>>(() => {
    const stored = readUiState<string[] | null>(outlineStorageKey, null);
    const initial = new Set<string>(
      Array.isArray(stored)
        ? stored
        : snapshot.pages
            .filter((p) => Boolean(p.parentSlug))
            .map((p) => `page-${p.parentSlug}`),
    );
    if (activeView.kind === "page") {
      const bySlug = new Map(snapshot.pages.map((p) => [p.slug, p]));
      const seen = new Set<string>();
      let cur = bySlug.get(activeView.slug);
      if (cur) initial.delete(`phase-${cur.phase}`);
      while (cur?.parentSlug && !seen.has(cur.parentSlug)) {
        seen.add(cur.parentSlug);
        initial.delete(`page-${cur.parentSlug}`);
        cur = bySlug.get(cur.parentSlug);
      }
    }
    return initial;
  });

  useEffect(() => {
    writeUiState(outlineStorageKey, Array.from(collapsedNodes));
  }, [outlineStorageKey, collapsedNodes]);

  useEffect(() => {
    if (activeView.kind !== "page") return;
    const bySlug = new Map(snapshot.pages.map((p) => [p.slug, p]));
    const ancestors: string[] = [];
    const seen = new Set<string>();
    let cur = bySlug.get(activeView.slug);
    if (cur) ancestors.push(`phase-${cur.phase}`);
    while (cur?.parentSlug && !seen.has(cur.parentSlug)) {
      seen.add(cur.parentSlug);
      ancestors.push(`page-${cur.parentSlug}`);
      cur = bySlug.get(cur.parentSlug);
    }
    if (cur || bySlug.has(activeView.slug)) {
      const groups = snapshot.pageGrouping?.groups.filter((g) =>
        g.pages.includes(activeView.slug),
      );
      ancestors.push(
        ...(groups?.length
          ? groups.map((g) => groupNodeId(g.id))
          : [OTHER_PAGES]),
      );
    }
    if (ancestors.length === 0) return;
    setCollapsedNodes((prev) => {
      if (!ancestors.some((id) => prev.has(id))) return prev;
      const next = new Set(prev);
      for (const id of ancestors) next.delete(id);
      return next;
    });
  }, [activeView, snapshot.pages, snapshot.pageGrouping]);

  const shownIteration =
    activeView.kind === "iterations" ? activeView.iterationId : undefined;
  useEffect(() => {
    if (!shownIteration) return;
    setCollapsedNodes(
      (prev) =>
        new Set([
          ...prev,
          UNFOLDED_ITERATIONS,
          unfoldedIteration(shownIteration),
        ]),
    );
  }, [shownIteration]);

  const [shownExpanded, setShownExpanded] = usePersistedState<boolean>(
    "initiative-expanded",
    true,
    (v): v is boolean => typeof v === "boolean",
  );
  const [docsExpanded, setDocsExpanded] = usePersistedState<boolean>(
    "outline-docs-expanded",
    true,
    (v): v is boolean => typeof v === "boolean",
  );
  const [isGrouped, setIsGrouped] = usePersistedState<boolean>(
    `outline-grouped:${localNameOf(snapshot.initiative)}`,
    false,
    (v): v is boolean => typeof v === "boolean",
  );
  const grouping = isGrouped ? snapshot.pageGrouping : null;
  const [collapsedDocDirs, setCollapsedDocDirs] = useState<
    Record<string, boolean>
  >({});
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(
    () => new Set(),
  );
  const lastAnchorKeyRef = useRef<string | null>(null);
  const [draggingSlug, setDraggingSlug] = useState<string | null>(null);
  const [dropHint, setDropHint] = useState<DropHint | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    readonly x: number;
    readonly y: number;
    readonly items: readonly SidebarContextMenuItem[];
  } | null>(null);

  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") setContextMenu(null);
    };
    window.addEventListener("click", close);
    window.addEventListener("contextmenu", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("contextmenu", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [contextMenu]);

  useEffect(() => {
    if (!selectionMode && selectedKeys.size === 0) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        setSelectionMode(false);
        setSelectedKeys(new Set());
        lastAnchorKeyRef.current = null;
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectionMode, selectedKeys.size]);

  const registeredViews = listSidebarViews();
  const viewsByPhase = new Map<PhaseId, SidebarViewSpec[]>();
  const dynamicPhaseViews: SidebarViewSpec[] = [];
  const globalViews: SidebarViewSpec[] = [];
  for (const v of registeredViews) {
    if (v.phase) {
      const list = viewsByPhase.get(v.phase) ?? [];
      list.push(v);
      viewsByPhase.set(v.phase, list);
    } else if (v.phaseBadgeCount) {
      dynamicPhaseViews.push(v);
    } else {
      globalViews.push(v);
    }
  }

  const orderedPhases = [...snapshot.playbook.phases].sort(
    (a, b) => a.order - b.order,
  );
  const enabledPhaseNodes: OutlineNode[] = [];
  const disabledPhases: PlaybookPhase[] = [];

  for (const pbPhase of orderedPhases) {
    if (!enabledPhases.includes(pbPhase.id)) {
      disabledPhases.push(pbPhase);
      continue;
    }
    const completion = evaluatePhaseCompletion(pbPhase, {
      phase: pbPhase.id,
      pages: snapshot.pages,
      records: snapshot.records,
    });
    enabledPhaseNodes.push({
      id: `phase-${pbPhase.id}`,
      phase: pbPhase.id,
      label: pbPhase.label,
      target: { kind: "phase-cover", phase: pbPhase.id },
      badge: `${completion.metCount}/${completion.totalCount}`,
      badgePositive: completion.percent === 100 && completion.totalCount > 0,
      kind: "phase",
      children: buildPhaseChildren(snapshot, pbPhase.id, [
        ...(viewsByPhase.get(pbPhase.id) ?? []),
        ...dynamicPhaseViews,
      ]),
    });
  }

  const shownNodes = grouping
    ? buildGroupNodes(
        grouping,
        snapshot,
        enabledPhaseNodes,
        new Set(registeredViews.filter((v) => v.first).map((v) => v.id)),
      )
    : enabledPhaseNodes;

  const visibleSelectableKeys: string[] = [];
  const collectVisibleSelectable = (nodes: readonly OutlineNode[]) => {
    for (const n of nodes) {
      const canRemove = n.kind === "phase" && !requiredPhases.has(n.phase);
      const slug =
        n.kind === "page" && n.target?.kind === "page" ? n.target.slug : null;
      const key = canRemove ? `phase:${n.phase}` : slug ? `page:${slug}` : null;
      if (key) visibleSelectableKeys.push(key);
      if (n.children && n.children.length > 0 && !collapsedNodes.has(n.id)) {
        collectVisibleSelectable(n.children);
      }
    }
  };
  collectVisibleSelectable(shownNodes);

  const toggleSelection = (
    key: string,
    modifiers?: { readonly shiftKey?: boolean; readonly multiKey?: boolean },
  ) => {
    const activePageKey =
      activeView.kind === "page" ? `page:${activeView.slug}` : null;
    if (!selectionMode) setSelectionMode(true);

    if (modifiers?.shiftKey) {
      const anchor = lastAnchorKeyRef.current ?? activePageKey ?? key;
      const range = rangeBetween(visibleSelectableKeys, anchor, key);
      if (range) {
        setSelectedKeys((prev) => {
          const next = modifiers.multiKey ? new Set(prev) : new Set<string>();
          for (const k of range) next.add(k);
          return next;
        });
        return;
      }
    }

    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (
        !selectionMode &&
        modifiers?.multiKey &&
        activePageKey &&
        activePageKey !== key &&
        next.size === 0
      ) {
        next.add(activePageKey);
      }
      if (next.has(key)) next.delete(key);
      else next.add(key);
      if (next.size === 0) {
        setSelectionMode(false);
        lastAnchorKeyRef.current = null;
      }
      return next;
    });
    lastAnchorKeyRef.current = key;
  };

  const exitSelectionMode = () => {
    setSelectionMode(false);
    setSelectedKeys(new Set());
    lastAnchorKeyRef.current = null;
  };

  const selectedPageSlugs = Array.from(selectedKeys)
    .filter((k) => k.startsWith("page:"))
    .map((k) => k.slice(5));

  const triggerBatchDelete = () => {
    if (!onBatchDelete) return;
    const pages: string[] = [];
    const phases: PhaseId[] = [];
    for (const key of selectedKeys) {
      if (key.startsWith("page:")) pages.push(key.slice(5));
      else if (key.startsWith("phase:")) phases.push(key.slice(6));
    }
    if (pages.length === 0 && phases.length === 0) return;
    onBatchDelete({ pages, phases });
    exitSelectionMode();
  };

  const triggerBatchMerge = () => {
    if (!onBatchMerge || selectedPageSlugs.length < 2) return;
    onBatchMerge(selectedPageSlugs);
    exitSelectionMode();
  };

  const toggleNode = (id: string) => {
    setCollapsedNodes((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const openContextMenu = (
    e: MouseEvent,
    items: readonly SidebarContextMenuItem[],
  ) => {
    if (items.length === 0) return;
    const menuWidth = 210;
    const menuHeight = items.length * 32 + 12;
    const x = Math.min(e.clientX, window.innerWidth - menuWidth - 8);
    const y = Math.min(e.clientY, window.innerHeight - menuHeight - 8);
    setContextMenu({ x: Math.max(8, x), y: Math.max(8, y), items });
  };

  const isDescendantOf = (
    candidateSlug: string,
    ancestorSlug: string,
  ): boolean => {
    const bySlug = new Map(snapshot.pages.map((p) => [p.slug, p]));
    const seen = new Set<string>();
    let cur = bySlug.get(candidateSlug);
    while (cur?.parentSlug && !seen.has(cur.parentSlug)) {
      if (cur.parentSlug === ancestorSlug) return true;
      seen.add(cur.parentSlug);
      cur = bySlug.get(cur.parentSlug);
    }
    return false;
  };

  const canDropOnNode = (node: OutlineNode): boolean => {
    if (!draggingSlug || !onMovePage) return false;
    if (node.kind === "phase") return true;
    if (node.kind === "page" && node.target?.kind === "page") {
      const targetSlug = node.target.slug;
      if (targetSlug === draggingSlug) return false;
      if (isDescendantOf(targetSlug, draggingSlug)) return false;
      return true;
    }
    return false;
  };

  const handleDropOnNode = (node: OutlineNode, position: DropPosition) => {
    if (!draggingSlug || !onMovePage) {
      setDraggingSlug(null);
      setDropHint(null);
      return;
    }
    const slug = draggingSlug;
    setDraggingSlug(null);
    setDropHint(null);

    const sortSiblings = (phase: PhaseId, parentSlug: string | null) =>
      snapshot.pages
        .filter(
          (p) =>
            p.slug !== slug &&
            p.phase === phase &&
            (p.parentSlug ?? null) === parentSlug,
        )
        .sort((a, b) => a.order - b.order || a.slug.localeCompare(b.slug));

    if (node.kind === "phase") {
      const siblings = sortSiblings(node.phase, null);
      onMovePage({
        slug,
        phase: node.phase,
        parentSlug: null,
        position: siblings.length,
      });
      return;
    }

    if (node.kind === "page" && node.target?.kind === "page") {
      const targetSlug = node.target.slug;
      const targetPage = snapshot.pages.find((p) => p.slug === targetSlug);
      if (!targetPage) return;

      if (position === "inside") {
        const siblings = sortSiblings(targetPage.phase, targetPage.slug);
        onMovePage({
          slug,
          phase: targetPage.phase,
          parentSlug: targetPage.slug,
          position: siblings.length,
        });
        setCollapsedNodes((prev) => {
          const next = new Set(prev);
          next.delete(`page-${targetPage.slug}`);
          return next;
        });
        return;
      }

      const parentSlug = targetPage.parentSlug ?? null;
      const siblings = sortSiblings(targetPage.phase, parentSlug);
      const targetIdx = siblings.findIndex((p) => p.slug === targetPage.slug);
      const insertPos =
        targetIdx < 0
          ? siblings.length
          : position === "before"
            ? targetIdx
            : targetIdx + 1;
      onMovePage({
        slug,
        phase: targetPage.phase,
        parentSlug,
        position: insertPos,
      });
    }
  };

  const handleNodeContextMenu = (e: MouseEvent, node: OutlineNode) => {
    const items: SidebarContextMenuItem[] = [];
    if (node.kind === "phase") {
      for (const act of getContextActions?.({
        kind: "phase",
        phase: node.phase,
        label: node.label,
      }) ?? []) {
        items.push({
          label: act.label,
          ...(act.icon ? { icon: act.icon } : {}),
          ...(act.danger ? { danger: act.danger } : {}),
          onSelect: () => void act.onSelect(),
        });
      }
      if (onReconcilePhase) {
        items.push({
          label: `Reconcile "${node.label}"`,
          icon: <RefreshCw className="h-3.5 w-3.5 shrink-0 opacity-75" />,
          onSelect: () => onReconcilePhase(node.phase),
        });
      }
      items.push({
        label: `New page in "${node.label}"`,
        icon: <Plus className="h-3.5 w-3.5 shrink-0 opacity-75" />,
        onSelect: () => onNewPage(node.phase),
      });
      if (!requiredPhases.has(node.phase)) {
        const key = `phase:${node.phase}`;
        items.push({
          label: selectedKeys.has(key) ? "Deselect phase" : "Select phase",
          icon: <CheckSquare className="h-3.5 w-3.5 shrink-0 opacity-75" />,
          onSelect: () => toggleSelection(key),
        });
        items.push({
          label: `Hide "${node.label}"`,
          icon: <Trash2 className="h-3.5 w-3.5 shrink-0" />,
          danger: true,
          onSelect: () => onRemovePhase(node.phase),
        });
      }
    } else if (node.kind === "page" && node.target?.kind === "page") {
      const slug = node.target.slug;
      const key = `page:${slug}`;
      items.push({
        label: "Open page",
        icon: <FileText className="h-3.5 w-3.5 shrink-0 opacity-75" />,
        onSelect: () => onSelectView({ kind: "page", slug }, node.phase),
      });
      const pageObj = snapshot.pages.find((p) => p.slug === slug);
      if (pageObj) {
        for (const act of getContextActions?.({
          kind: "page",
          page: pageObj,
        }) ?? []) {
          items.push({
            label: act.label,
            ...(act.icon ? { icon: act.icon } : {}),
            ...(act.danger ? { danger: act.danger } : {}),
            onSelect: () => void act.onSelect(),
          });
        }
      }
      if (onReconcilePage) {
        items.push({
          label: `Reconcile "${node.label}"`,
          icon: <RefreshCw className="h-3.5 w-3.5 shrink-0 opacity-75" />,
          onSelect: () => onReconcilePage(slug),
        });
      }
      items.push({
        label: `New page under "${node.label}"`,
        icon: <Plus className="h-3.5 w-3.5 shrink-0 opacity-75" />,
        onSelect: () => onNewPage(node.phase, slug),
      });
      items.push({
        label: selectedKeys.has(key) ? "Deselect" : "Select",
        icon: <CheckSquare className="h-3.5 w-3.5 shrink-0 opacity-75" />,
        onSelect: () => toggleSelection(key),
      });
      if (selectionMode || selectedKeys.size > 0) {
        items.push({
          label: "Exit selection (Esc)",
          icon: <X className="h-3.5 w-3.5 shrink-0 opacity-75" />,
          onSelect: exitSelectionMode,
        });
      }
      if (onBatchMerge && selectedPageSlugs.length >= 2) {
        items.push({
          label: `Merge ${selectedPageSlugs.length} selected pages`,
          icon: <GitMerge className="h-3.5 w-3.5 shrink-0 opacity-75" />,
          onSelect: triggerBatchMerge,
        });
      }
      items.push({
        label: "Delete page",
        icon: <Trash2 className="h-3.5 w-3.5 shrink-0" />,
        danger: true,
        onSelect: () => onDeletePage(slug),
      });
    }
    openContextMenu(e, items);
  };

  const renderDocsTreeNodes = (
    nodes: readonly DocsTreeNode[],
    depth = 0,
  ): ReactNode =>
    nodes.map((node) => {
      if (node.kind === "dir") {
        const isOpen = !(collapsedDocDirs[node.path] ?? false);
        const isIndexActive =
          activeView.kind === "docs" &&
          Boolean(node.indexDocPath) &&
          activeView.docPath === node.indexDocPath;
        return (
          <div key={`doc-dir:${node.path}`}>
            {/* biome-ignore lint/a11y/noStaticElementInteractions: directory tree toggle row */}
            {/* biome-ignore lint/a11y/useKeyWithClickEvents: inner toggle button handles keyboard activation */}
            <div
              onClick={() => {
                if (node.indexDocPath) {
                  onSelectView(
                    { kind: "docs", docPath: node.indexDocPath },
                    activePhase,
                  );
                  setCollapsedDocDirs((prev) => ({
                    ...prev,
                    [node.path]: false,
                  }));
                } else {
                  setCollapsedDocDirs((prev) => ({
                    ...prev,
                    [node.path]: !(prev[node.path] ?? false),
                  }));
                }
              }}
              className={`flex w-full cursor-pointer items-center gap-1.5 py-1 pr-2 text-left text-xs transition ${
                isIndexActive
                  ? "font-semibold"
                  : "at-text-support font-medium hover:opacity-80"
              }`}
              style={
                isIndexActive
                  ? {
                      paddingLeft: `${8 + depth * 12}px`,
                      backgroundColor: "var(--accent-subtle)",
                      color: "var(--text-default)",
                      borderLeft: "2px solid var(--accent-bg)",
                    }
                  : { paddingLeft: `${8 + depth * 12}px` }
              }
            >
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setCollapsedDocDirs((prev) => ({
                    ...prev,
                    [node.path]: !(prev[node.path] ?? false),
                  }));
                }}
                className="p-0.5 opacity-70 hover:opacity-100"
                aria-label={
                  isOpen ? `Collapse ${node.label}` : `Expand ${node.label}`
                }
              >
                {isOpen ? (
                  <ChevronDown className="h-3 w-3 shrink-0" />
                ) : (
                  <ChevronRight className="h-3 w-3 shrink-0" />
                )}
              </button>
              {isOpen ? (
                <FolderOpen className="h-3.5 w-3.5 shrink-0 opacity-75" />
              ) : (
                <Folder className="h-3.5 w-3.5 shrink-0 opacity-75" />
              )}
              <span className="truncate">{node.label}</span>
            </div>
            {isOpen && renderDocsTreeNodes(node.children, depth + 1)}
          </div>
        );
      }

      const isActive =
        activeView.kind === "docs" &&
        (activeView.docPath === node.path ||
          (!activeView.docPath && node.path.toLowerCase() === "readme.md"));
      return (
        <button
          key={`doc-file:${node.path}`}
          type="button"
          onClick={() =>
            onSelectView({ kind: "docs", docPath: node.path }, activePhase)
          }
          style={
            isActive
              ? {
                  paddingLeft: `${14 + depth * 12}px`,
                  backgroundColor: "var(--accent-subtle)",
                  color: "var(--text-default)",
                  borderLeft: "2px solid var(--accent-bg)",
                }
              : { paddingLeft: `${14 + depth * 12}px` }
          }
          className={`flex w-full items-center gap-1.5 py-1 pr-2 text-left text-xs transition ${
            isActive
              ? "font-semibold"
              : "at-text-support font-normal hover:opacity-80"
          }`}
        >
          <FileText className="h-3.5 w-3.5 shrink-0 opacity-70" />
          <span className="truncate">{node.title}</span>
        </button>
      );
    });

  if (collapsed) {
    return (
      <div className="flex flex-1 flex-col items-center gap-1 overflow-y-auto p-1.5">
        {snapshot.initiatives.map((init) => {
          const isShown = init.id === snapshot.initiative.id;
          return (
            <button
              key={init.id}
              type="button"
              title={init.title}
              onClick={() => onSwitchInitiative(init.id)}
              className={`flex h-8 w-8 items-center justify-center text-xs font-bold ${
                isShown ? "at-btn-primary" : "at-btn-secondary"
              }`}
            >
              {init.title.slice(0, 1).toUpperCase()}
            </button>
          );
        })}
        <button
          type="button"
          title="New initiative"
          onClick={onCreateInitiative}
          className="at-btn-secondary mt-1 flex h-8 w-8 items-center justify-center"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </div>
    );
  }

  return (
    <div
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
      data-atelier-component="phase-outline"
    >
      <div className="at-border-subtle flex shrink-0 items-center justify-between gap-2 border-b px-3 py-2">
        <span className="at-text-muted text-[10px] font-semibold tracking-wider uppercase">
          Initiatives
        </span>
        <button
          type="button"
          onClick={onCreateInitiative}
          title="New initiative"
          aria-label="New initiative"
          className="at-btn-secondary inline-flex h-6 w-6 shrink-0 items-center justify-center"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto py-1.5">
        {snapshot.initiatives.map((init) => {
          const isShown = init.id === snapshot.initiative.id;
          const isOverviewSelected =
            isShown && activeView.kind === "initiative-home";

          return (
            <div key={init.id} className="mb-1">
              {/* biome-ignore lint/a11y/noStaticElementInteractions: initiative tree root row */}
              {/* biome-ignore lint/a11y/useKeyWithClickEvents: inner buttons handle keyboard activation */}
              <div
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const items: SidebarContextMenuItem[] = [
                    {
                      label: "Open overview",
                      icon: (
                        <Briefcase className="h-3.5 w-3.5 shrink-0 opacity-75" />
                      ),
                      onSelect: () => {
                        if (isShown) {
                          onSelectView(
                            { kind: "initiative-home" },
                            activePhase,
                          );
                        } else {
                          onSwitchInitiative(init.id);
                        }
                        setShownExpanded(true);
                      },
                    },
                    {
                      label: "New initiative",
                      icon: (
                        <Plus className="h-3.5 w-3.5 shrink-0 opacity-75" />
                      ),
                      onSelect: onCreateInitiative,
                    },
                    {
                      label: "Delete initiative",
                      icon: <Trash2 className="h-3.5 w-3.5 shrink-0" />,
                      danger: true,
                      onSelect: () => onDeleteInitiative(init.id),
                    },
                  ];
                  openContextMenu(e, items);
                }}
                onClick={() => {
                  if (isShown) {
                    onSelectView({ kind: "initiative-home" }, activePhase);
                    setShownExpanded(true);
                  } else {
                    onSwitchInitiative(init.id);
                    setShownExpanded(true);
                  }
                }}
                className={`group flex cursor-pointer items-center justify-between gap-1.5 px-2 py-1.5 text-xs transition ${
                  isOverviewSelected
                    ? "at-btn-primary font-bold"
                    : isShown
                      ? "at-subtle font-bold"
                      : "at-text-support font-semibold hover:opacity-80"
                }`}
                data-atelier-component="initiative-tree-node"
              >
                <div className="flex min-w-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      if (isShown) {
                        setShownExpanded((v) => !v);
                      } else {
                        onSwitchInitiative(init.id);
                        setShownExpanded(true);
                      }
                    }}
                    className="p-0.5 opacity-70 hover:opacity-100"
                    aria-label={
                      isShown && shownExpanded
                        ? "Collapse initiative"
                        : "Expand initiative"
                    }
                  >
                    {isShown && shownExpanded ? (
                      <ChevronDown className="h-3 w-3" />
                    ) : (
                      <ChevronRight className="h-3 w-3" />
                    )}
                  </button>
                  <Briefcase className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{init.title}</span>
                </div>

                {snapshot.initiatives.length > 1 && (
                  <button
                    type="button"
                    title={`Delete initiative "${init.title}"`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteInitiative(init.id);
                    }}
                    className="p-0.5 opacity-0 transition hover:opacity-100 group-hover:opacity-60"
                    aria-label={`Delete initiative ${init.title}`}
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                )}
              </div>

              {isShown && shownExpanded && (
                <div className="at-border-subtle ml-3 border-l pl-0.5">
                  <div
                    className="at-text-muted mt-1 truncate px-2 pb-1 font-mono text-[10px] font-bold tracking-wider uppercase"
                    title="The Playbook of this initiative"
                  >
                    {snapshot.playbook.name}
                  </div>
                  {snapshot.pageGrouping && (
                    <GroupingSwitch
                      label={snapshot.pageGrouping.label}
                      isGrouped={isGrouped}
                      onChange={setIsGrouped}
                    />
                  )}
                  {/* The enabled phases, or the groups of the Playbook */}
                  {shownNodes.map((node) => (
                    <OutlineRow
                      key={node.id}
                      node={node}
                      depth={1}
                      activeView={activeView}
                      requiredPhases={requiredPhases}
                      waitingPages={waitingPages}
                      selectionMode={selectionMode}
                      selectedKeys={selectedKeys}
                      onToggleSelection={toggleSelection}
                      collapsedNodes={collapsedNodes}
                      onToggle={toggleNode}
                      onSelect={onSelectView}
                      onNewPage={onNewPage}
                      onRemovePhase={onRemovePhase}
                      onDeletePage={onDeletePage}
                      onContextMenuNode={handleNodeContextMenu}
                      canDrag={!grouping}
                      draggingSlug={draggingSlug}
                      dropHint={dropHint}
                      canDropOnNode={canDropOnNode}
                      onDragStartPage={(slug) => setDraggingSlug(slug)}
                      onDragOverNode={(n, pos) =>
                        setDropHint((prev) =>
                          prev?.targetId === n.id && prev.position === pos
                            ? prev
                            : { targetId: n.id, position: pos },
                        )
                      }
                      onDropOnNode={handleDropOnNode}
                      onDragEndPage={() => {
                        setDraggingSlug(null);
                        setDropHint(null);
                      }}
                    />
                  ))}

                  {/* Optional Disabled Playbook Phases */}
                  {!grouping && disabledPhases.length > 0 && (
                    <div className="mt-1 space-y-1 px-2 pb-1">
                      {disabledPhases.map((pbPhase) => (
                        <button
                          key={pbPhase.id}
                          type="button"
                          onClick={() => onEnablePhase(pbPhase.id)}
                          className="at-border at-text-support flex w-full items-center gap-1.5 border border-dashed px-2 py-1 text-left text-[11px] hover:opacity-80"
                        >
                          <Plus className="h-3 w-3 shrink-0" />
                          <span className="truncate">{pbPhase.label}</span>
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Global Playbook Views (separate from phases) */}
                  {globalViews.length > 0 && (
                    <div className="at-border-subtle mt-2 border-t pt-2">
                      {globalViews.map((view) => {
                        const isActive =
                          activeView.kind === "sidebar-view" &&
                          activeView.viewId === view.id;
                        const count = view.badgeCount
                          ? view.badgeCount(snapshot)
                          : view.collection
                            ? (snapshot.records[view.collection]?.length ?? 0)
                            : undefined;
                        return (
                          <button
                            key={view.id}
                            type="button"
                            onClick={() =>
                              onSelectView(
                                { kind: "sidebar-view", viewId: view.id },
                                activePhase,
                              )
                            }
                            style={
                              isActive
                                ? {
                                    backgroundColor: "var(--accent-subtle)",
                                    color: "var(--text-default)",
                                    boxShadow: "inset 2px 0 0 var(--accent-bg)",
                                  }
                                : undefined
                            }
                            className={`flex w-full cursor-pointer items-center justify-between gap-2 py-1 pr-2 pl-2.5 text-left text-xs transition ${
                              isActive
                                ? "font-semibold"
                                : "at-text-support hover:opacity-80"
                            }`}
                          >
                            <span className="inline-flex min-w-0 items-center gap-1.5">
                              <Layers className="h-3.5 w-3.5 shrink-0 opacity-70" />
                              <span className="truncate">{view.label}</span>
                            </span>
                            {count !== undefined && (
                              <span className="at-subtle shrink-0 border px-1 py-0.2 font-mono text-[10px]">
                                {count}
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  <div className="at-border-subtle mt-2 border-t pt-2">
                    {!isStaticReadOnlyMode() && (
                      <AgentsNav
                        activeView={activeView}
                        onSelect={(v) => onSelectView(v, activePhase)}
                        collapsedNodes={collapsedNodes}
                        onToggle={toggleNode}
                      />
                    )}

                    {/* Atelier Impact */}
                    <button
                      type="button"
                      onClick={() =>
                        onSelectView({ kind: "impact" }, activePhase)
                      }
                      style={
                        activeView.kind === "impact"
                          ? {
                              backgroundColor: "var(--accent-subtle)",
                              color: "var(--text-default)",
                              boxShadow: "inset 2px 0 0 var(--accent-bg)",
                            }
                          : undefined
                      }
                      className={`flex w-full cursor-pointer items-center justify-between gap-1.5 py-1.5 pr-2 pl-2 text-left text-xs transition ${
                        activeView.kind === "impact"
                          ? "font-semibold"
                          : "at-text-support font-medium hover:opacity-80"
                      }`}
                      data-atelier-component="impact-nav"
                    >
                      <span className="flex min-w-0 items-center gap-1.5">
                        <span className="inline-block h-4 w-4 shrink-0" />
                        <BarChart3
                          className="h-3.5 w-3.5 shrink-0"
                          style={{ color: "var(--accent-text)" }}
                        />
                        <span className="truncate">Atelier Impact</span>
                      </span>
                      {snapshot.impact && (
                        <span
                          className="at-subtle shrink-0 border px-1 py-0.2 font-mono text-[10px]"
                          style={
                            snapshot.impact.outcome === "validated"
                              ? {
                                  backgroundColor: "var(--positive-subtle)",
                                  color: "var(--positive-text)",
                                }
                              : snapshot.impact.outcome === "partial"
                                ? {
                                    backgroundColor: "var(--warn-subtle)",
                                    borderColor: "var(--warn-border)",
                                    color: "var(--warn-text)",
                                  }
                                : undefined
                          }
                        >
                          {snapshot.impact.metCount}/
                          {snapshot.impact.evaluatedCount}
                        </span>
                      )}
                    </button>

                    {/* Archive / Iterations expandable hierarchy */}
                    <div>
                      {/* biome-ignore lint/a11y/noStaticElementInteractions: expandable archive root row */}
                      {/* biome-ignore lint/a11y/useKeyWithClickEvents: inner toggle button handles keyboard activation */}
                      <div
                        onClick={() =>
                          onSelectView({ kind: "iterations" }, activePhase)
                        }
                        style={
                          activeView.kind === "iterations" &&
                          !activeView.iterationId
                            ? {
                                backgroundColor: "var(--accent-subtle)",
                                color: "var(--text-default)",
                                boxShadow: "inset 2px 0 0 var(--accent-bg)",
                              }
                            : undefined
                        }
                        className={`flex cursor-pointer items-center justify-between gap-1.5 py-1.5 pr-2 pl-2 text-xs transition ${
                          activeView.kind === "iterations" &&
                          !activeView.iterationId
                            ? "font-semibold"
                            : "at-text-support font-medium hover:opacity-80"
                        }`}
                        data-atelier-component="iterations-nav"
                      >
                        <div className="flex min-w-0 items-center gap-1.5">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleNode(UNFOLDED_ITERATIONS);
                            }}
                            className="at-text-muted flex h-4 w-4 shrink-0 items-center justify-center hover:opacity-80"
                            aria-label="Toggle iterations"
                          >
                            {snapshot.iterations.length > 0 ? (
                              collapsedNodes.has(UNFOLDED_ITERATIONS) ? (
                                <ChevronDown className="h-3 w-3" />
                              ) : (
                                <ChevronRight className="h-3 w-3" />
                              )
                            ) : null}
                          </button>
                          <Archive
                            className="h-3.5 w-3.5 shrink-0"
                            style={{ color: "var(--accent-text)" }}
                          />
                          <span className="truncate">Iterations</span>
                        </div>
                        {snapshot.iterations.length > 0 && (
                          <span className="at-subtle shrink-0 border px-1 py-0.2 font-mono text-[10px]">
                            {snapshot.iterations.length}
                          </span>
                        )}
                      </div>

                      {collapsedNodes.has(UNFOLDED_ITERATIONS) &&
                        snapshot.iterations.length > 0 && (
                          <div className="at-border-subtle ml-4 border-l pl-1">
                            {[...snapshot.iterations]
                              .sort((a, b) => b.number - a.number)
                              .map((iter) => {
                                const iterKey = `iter-${iter.id}`;
                                const iterCollapsed = !collapsedNodes.has(
                                  unfoldedIteration(iter.id),
                                );
                                const allIterPages = listIterationPages(iter);
                                const phaseGroups =
                                  iter.phaseSnapshots &&
                                  iter.phaseSnapshots.length > 0
                                    ? [...iter.phaseSnapshots]
                                        .sort((a, b) => a.order - b.order)
                                        .map((ph) => ({
                                          id: ph.id,
                                          label: ph.label,
                                          pages:
                                            iter.pagesByPhase?.[ph.id] ?? [],
                                        }))
                                    : Object.entries(
                                        iter.pagesByPhase ?? {},
                                      ).map(([phId, pgs]) => ({
                                        id: phId,
                                        label:
                                          snapshot.playbook.phases.find(
                                            (p) => p.id === phId,
                                          )?.label ?? phId,
                                        pages: pgs,
                                      }));
                                const isIterActive =
                                  activeView.kind === "iterations" &&
                                  activeView.iterationId === iter.id &&
                                  !activeView.iterationPhase &&
                                  !activeView.pageSlug;

                                return (
                                  <div key={iter.id}>
                                    {/* biome-ignore lint/a11y/noStaticElementInteractions: expandable iteration row */}
                                    {/* biome-ignore lint/a11y/useKeyWithClickEvents: inner toggle button handles keyboard activation */}
                                    <div
                                      onClick={() =>
                                        onSelectView(
                                          {
                                            kind: "iterations",
                                            iterationId: iter.id,
                                          },
                                          activePhase,
                                        )
                                      }
                                      style={
                                        isIterActive
                                          ? {
                                              backgroundColor:
                                                "var(--accent-subtle)",
                                              color: "var(--text-default)",
                                              boxShadow:
                                                "inset 2px 0 0 var(--accent-bg)",
                                            }
                                          : undefined
                                      }
                                      className={`flex cursor-pointer items-center justify-between gap-1 py-1 pr-2 pl-1 text-xs transition ${
                                        isIterActive
                                          ? "font-semibold"
                                          : "at-text-support hover:opacity-80"
                                      }`}
                                    >
                                      <div className="flex min-w-0 items-center gap-1">
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            toggleNode(
                                              unfoldedIteration(iter.id),
                                            );
                                          }}
                                          className="at-text-muted flex h-3.5 w-3.5 shrink-0 items-center justify-center"
                                          aria-label={`Toggle Iteration #${iter.number}`}
                                        >
                                          {iterCollapsed ? (
                                            <ChevronRight className="h-3 w-3" />
                                          ) : (
                                            <ChevronDown className="h-3 w-3" />
                                          )}
                                        </button>
                                        <span className="truncate font-mono text-[11px]">
                                          Iteration #{iter.number}
                                        </span>
                                      </div>
                                      <span className="at-text-muted shrink-0 font-mono text-[10px]">
                                        {allIterPages.length}
                                      </span>
                                    </div>

                                    {!iterCollapsed && (
                                      <div className="at-border-subtle ml-3.5 border-l pl-1">
                                        {phaseGroups
                                          .filter((g) => g.pages.length > 0)
                                          .map((group) => {
                                            const groupKey = `${iterKey}-${group.id}`;
                                            const groupCollapsed =
                                              collapsedNodes.has(groupKey);
                                            const isGroupActive =
                                              activeView.kind ===
                                                "iterations" &&
                                              activeView.iterationId ===
                                                iter.id &&
                                              activeView.iterationPhase ===
                                                group.id &&
                                              !activeView.pageSlug;
                                            return (
                                              <div key={group.id}>
                                                {/* biome-ignore lint/a11y/noStaticElementInteractions: expandable archived phase row */}
                                                {/* biome-ignore lint/a11y/useKeyWithClickEvents: inner toggle button handles keyboard activation */}
                                                <div
                                                  onClick={() =>
                                                    onSelectView(
                                                      {
                                                        kind: "iterations",
                                                        iterationId: iter.id,
                                                        iterationPhase:
                                                          group.id,
                                                      },
                                                      activePhase,
                                                    )
                                                  }
                                                  style={
                                                    isGroupActive
                                                      ? {
                                                          backgroundColor:
                                                            "var(--accent-subtle)",
                                                          color:
                                                            "var(--text-default)",
                                                          boxShadow:
                                                            "inset 2px 0 0 var(--accent-bg)",
                                                        }
                                                      : undefined
                                                  }
                                                  className={`flex cursor-pointer items-center justify-between gap-1 py-1 pr-2 pl-1 text-[11px] transition ${
                                                    isGroupActive
                                                      ? "font-semibold"
                                                      : "at-text-muted font-medium hover:opacity-80"
                                                  }`}
                                                >
                                                  <div className="flex min-w-0 items-center gap-1">
                                                    <button
                                                      type="button"
                                                      onClick={(e) => {
                                                        e.stopPropagation();
                                                        toggleNode(groupKey);
                                                      }}
                                                      className="flex h-3.5 w-3.5 shrink-0 items-center justify-center"
                                                      aria-label={`Toggle ${group.label}`}
                                                    >
                                                      {groupCollapsed ? (
                                                        <ChevronRight className="h-3 w-3 shrink-0" />
                                                      ) : (
                                                        <ChevronDown className="h-3 w-3 shrink-0" />
                                                      )}
                                                    </button>
                                                    <span className="truncate">
                                                      {group.label}
                                                    </span>
                                                  </div>
                                                  <span className="shrink-0 font-mono text-[10px]">
                                                    {group.pages.length}
                                                  </span>
                                                </div>
                                                {!groupCollapsed && (
                                                  <div className="at-border-subtle ml-3 border-l pl-1">
                                                    {group.pages.map((p) => {
                                                      const isPageActive =
                                                        activeView.kind ===
                                                          "iterations" &&
                                                        activeView.iterationId ===
                                                          iter.id &&
                                                        activeView.pageSlug ===
                                                          p.slug;
                                                      return (
                                                        <button
                                                          key={p.slug}
                                                          type="button"
                                                          onClick={() =>
                                                            onSelectView(
                                                              {
                                                                kind: "iterations",
                                                                iterationId:
                                                                  iter.id,
                                                                pageSlug:
                                                                  p.slug,
                                                              },
                                                              activePhase,
                                                            )
                                                          }
                                                          style={
                                                            isPageActive
                                                              ? {
                                                                  backgroundColor:
                                                                    "var(--accent-subtle)",
                                                                  color:
                                                                    "var(--text-default)",
                                                                  boxShadow:
                                                                    "inset 2px 0 0 var(--accent-bg)",
                                                                }
                                                              : undefined
                                                          }
                                                          className={`flex w-full cursor-pointer items-center gap-1.5 py-1 pr-2 pl-2 text-left text-[11px] transition ${
                                                            isPageActive
                                                              ? "font-semibold"
                                                              : "at-text-support hover:opacity-80"
                                                          }`}
                                                        >
                                                          <FileText className="at-text-muted h-3 w-3 shrink-0" />
                                                          <span className="truncate">
                                                            {p.title}
                                                          </span>
                                                        </button>
                                                      );
                                                    })}
                                                  </div>
                                                )}
                                              </div>
                                            );
                                          })}
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                          </div>
                        )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          );
        })}

        {/* Expandable Documentation Hierarchy */}
        {docsReport?.configured && docsReport.tree.length > 0 && (
          <div className="at-border-subtle mt-2 border-t pt-2">
            {/* biome-ignore lint/a11y/noStaticElementInteractions: expandable docs root row */}
            {/* biome-ignore lint/a11y/useKeyWithClickEvents: inner toggle button handles keyboard activation */}
            <div
              onClick={() => {
                onSelectView({ kind: "docs" }, activePhase);
                setDocsExpanded(true);
              }}
              className={`flex cursor-pointer items-center justify-between gap-1.5 px-2 py-1.5 text-xs transition ${
                activeView.kind === "docs" &&
                (
                  !activeView.docPath ||
                    activeView.docPath.toLowerCase() === "readme.md"
                )
                  ? "at-btn-primary font-bold"
                  : activeView.kind === "docs"
                    ? "at-subtle font-bold"
                    : "at-text-support font-semibold hover:opacity-80"
              }`}
              data-atelier-component="docs-tree-node"
            >
              <div className="flex min-w-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setDocsExpanded((v) => !v);
                  }}
                  className="p-0.5 opacity-70 hover:opacity-100"
                  aria-label={
                    docsExpanded
                      ? "Collapse documentation"
                      : "Expand documentation"
                  }
                >
                  {docsExpanded ? (
                    <ChevronDown className="h-3 w-3" />
                  ) : (
                    <ChevronRight className="h-3 w-3" />
                  )}
                </button>
                <BookOpen className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">Documentation</span>
              </div>
              <span className="at-subtle shrink-0 border px-1 font-mono text-[10px]">
                {docsReport.documents.length}
              </span>
            </div>
            {docsExpanded && (
              <div className="at-border-subtle ml-3 border-l pl-0.5">
                {renderDocsTreeNodes(
                  docsReport.tree.filter(
                    (n) =>
                      !(
                        n.kind === "file" &&
                        (n.path.toLowerCase() === "readme.md" ||
                          n.path.toLowerCase() === "index.md")
                      ),
                  ),
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Multi-select batch action bar */}
      {(selectionMode || selectedKeys.size > 0) && (
        <div
          data-atelier-component="sidebar-batch-bar"
          className="at-border-subtle at-subtle shrink-0 space-y-1.5 border-t px-2.5 py-2 text-[11px]"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="at-text-support font-semibold">
              {selectedKeys.size} selected
            </span>
            <button
              type="button"
              onClick={exitSelectionMode}
              className="at-text-muted inline-flex items-center gap-0.5 text-[11px] hover:underline"
            >
              <X className="h-3 w-3" />
              Done
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-1">
            {onBatchMerge && selectedPageSlugs.length >= 2 && (
              <button
                type="button"
                onClick={triggerBatchMerge}
                data-atelier-component="sidebar-batch-merge"
                title="Let an agent put the selected pages together in one page"
                className="at-btn-primary inline-flex items-center gap-1 px-2 py-0.5 font-semibold"
              >
                <GitMerge className="h-3 w-3" />
                Merge ({selectedPageSlugs.length})
              </button>
            )}
            {onBatchDelete && (
              <button
                type="button"
                disabled={selectedKeys.size === 0}
                onClick={triggerBatchDelete}
                className="inline-flex items-center gap-1 border px-2 py-0.5 font-semibold disabled:opacity-40"
                style={{
                  backgroundColor: "var(--danger-subtle)",
                  borderColor: "var(--danger-text)",
                  color: "var(--danger-text)",
                }}
              >
                <Trash2 className="h-3 w-3" />
                Delete ({selectedKeys.size})
              </button>
            )}
          </div>
        </div>
      )}

      {/* Right-click context menu */}
      {contextMenu && (
        // biome-ignore lint/a11y/useKeyWithClickEvents: menu closes via global Escape listener
        <div
          role="menu"
          className="at-surface at-border fixed z-50 min-w-44 border py-1 text-xs shadow-lg"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onClick={(e) => e.stopPropagation()}
        >
          {contextMenu.items.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              onClick={() => {
                setContextMenu(null);
                item.onSelect();
              }}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:opacity-80"
              style={
                item.danger
                  ? { color: "var(--danger-text)" }
                  : { color: "var(--text-default)" }
              }
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
