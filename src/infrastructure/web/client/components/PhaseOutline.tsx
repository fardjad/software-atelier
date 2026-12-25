import {
  Archive,
  BarChart3,
  BookOpen,
  Briefcase,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  FileText,
  Flame,
  Folder,
  FolderOpen,
  GitBranch,
  GitMerge,
  GripVertical,
  HelpCircle,
  Inbox,
  Plus,
  RefreshCw,
  Scale,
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
  type PageDocument,
  type PhaseId,
  type PlaybookPhase,
} from "../../../../model/index.ts";
import type { ClientSnapshot } from "../api.ts";
import { readUiState, usePersistedState, writeUiState } from "../ui-storage.ts";

export type PhaseArtifactSection =
  | "sources"
  | "decisions"
  | "diagrams"
  | "glossary"
  | "plan"
  | "questions";

export type PhaseViewTarget =
  | { readonly kind: "initiative-overview" }
  | { readonly kind: "docs"; readonly docPath?: string; readonly headingId?: string }
  | { readonly kind: "impact-report" }
  | {
      readonly kind: "iterations";
      readonly iterationId?: string;
      readonly archivePhase?: PhaseId;
      readonly pageSlug?: string;
    }
  | { readonly kind: "overview" }
  | { readonly kind: "page"; readonly slug: string; readonly headingId?: string }
  | {
      readonly kind: "artifact";
      readonly section: PhaseArtifactSection;
      readonly anchorId?: string;
    };

export interface OutlineNode {
  readonly id: string;
  readonly phase: PhaseId;
  readonly label: string;
  readonly target?: PhaseViewTarget;
  readonly badge?: string;
  readonly badgePositive?: boolean;
  readonly badgeWarning?: boolean;
  readonly kind:
    | "phase"
    | "page"
    | "heading"
    | "source"
    | "decision"
    | "diagram"
    | "glossary"
    | "plan"
    | "question";
  readonly children?: readonly OutlineNode[];
}

function buildPhaseChildren(
  snapshot: ClientSnapshot,
  phase: PhaseId,
): readonly OutlineNode[] {
  const children: OutlineNode[] = [];

  const pages = snapshot.pages.filter((p) => p.phase === phase);
  const pageBySlug = new Map(pages.map((p) => [p.slug, p]));
  const childrenByParent = new Map<string, PageDocument[]>();
  const rootPages: PageDocument[] = [];

  for (const p of pages) {
    if (p.parentSlug && p.parentSlug !== p.slug && pageBySlug.has(p.parentSlug)) {
      const list = childrenByParent.get(p.parentSlug) ?? [];
      list.push(p);
      childrenByParent.set(p.parentSlug, list);
    } else {
      rootPages.push(p);
    }
  }

  const driftedIds = new Set(
    (snapshot.drift?.nodes ?? []).filter((n) => n.drifted).map((n) => n.id),
  );

  const buildPageNode = (p: PageDocument): OutlineNode => {
    const subPages = childrenByParent.get(p.slug) ?? [];
    const state = snapshot.iterationStates?.[p.slug] ?? "open";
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

  for (const p of rootPages) {
    children.push(buildPageNode(p));
  }

  if (phase === "discover") {
    children.push({
      id: `grp-sources-${phase}`,
      phase,
      label: "Discovery Sources",
      target: { kind: "artifact", section: "sources" },
      badge: String(snapshot.sources.length),
      kind: "source",
    });
  }

  if (phase === "discuss") {
    children.push({
      id: `grp-decisions-${phase}`,
      phase,
      label: "Living Decisions",
      target: { kind: "artifact", section: "decisions" },
      badge: String(snapshot.decisions.length),
      kind: "decision",
    });
  }

  if (phase === "model") {
    const diagrams = snapshot.diagrams.filter((d) => d.phase === "model");
    children.push({
      id: `grp-diagrams-${phase}`,
      phase,
      label: "Diagrams",
      target: { kind: "artifact", section: "diagrams" },
      badge: String(diagrams.length),
      kind: "diagram",
    });

    children.push({
      id: `grp-glossary-${phase}`,
      phase,
      label: "Glossary",
      target: { kind: "artifact", section: "glossary" },
      badge: String(snapshot.glossary.length),
      kind: "glossary",
    });
  }


  const openQuestions = snapshot.questions.filter(
    (q) => q.phase === phase && q.status === "open",
  );
  if (openQuestions.length > 0) {
    children.push({
      id: `grp-questions-${phase}`,
      phase,
      label: "Open Questions",
      target: { kind: "artifact", section: "questions" },
      badge: String(openQuestions.length),
      kind: "question",
    });
  }

  return children;
}

export function buildInitiativeTree(
  snapshot: ClientSnapshot,
  enabledPhases: readonly PhaseId[],
): {
  readonly enabled: readonly OutlineNode[];
  readonly disabled: readonly PlaybookPhase[];
} {
  const enabled: OutlineNode[] = [];
  const disabled: PlaybookPhase[] = [];

  for (const pbPhase of snapshot.playbook.phases) {
    if (!enabledPhases.includes(pbPhase.id)) {
      disabled.push(pbPhase);
      continue;
    }

    const completion = evaluatePhaseCompletion(pbPhase, {
      phase: pbPhase.id,
      pages: snapshot.pages,
      sources: snapshot.sources,
      decisions: snapshot.decisions,
      glossary: snapshot.glossary,
      diagrams: snapshot.diagrams,
      questions: snapshot.questions,
      plan: snapshot.plan,
      report: snapshot.report,
    });

    enabled.push({
      id: `phase-${pbPhase.id}`,
      phase: pbPhase.id,
      label: pbPhase.label,
      target: { kind: "overview" },
      badge: `${completion.metCount}/${completion.totalCount}`,
      badgePositive: completion.percent === 100 && completion.totalCount > 0,
      kind: "phase",
      children: buildPhaseChildren(snapshot, pbPhase.id),
    });
  }

  return { enabled, disabled };
}

function isNodeActive(
  node: OutlineNode,
  activePhase: PhaseId,
  selected: PhaseViewTarget,
): boolean {
  if (selected.kind === "initiative-overview") return false;
  if (node.phase !== activePhase || !node.target) return false;
  const nt = node.target;
  if (nt.kind === "overview" && selected.kind === "overview") return true;
  if (nt.kind === "page" && selected.kind === "page") {
    return nt.slug === selected.slug;
  }
  if (nt.kind === "artifact" && selected.kind === "artifact") {
    return nt.section === selected.section;
  }
  return false;
}

function NodeIcon({
  kind,
  expanded,
}: {
  readonly kind: OutlineNode["kind"];
  readonly expanded?: boolean;
}) {
  switch (kind) {
    case "phase":
      return expanded ? (
        <FolderOpen className="h-3.5 w-3.5 shrink-0" />
      ) : (
        <Folder className="h-3.5 w-3.5 shrink-0" />
      );
    case "page":
      return <FileText className="h-3.5 w-3.5 shrink-0" />;
    case "source":
      return <Inbox className="h-3.5 w-3.5 shrink-0" />;
    case "decision":
      return <Scale className="h-3.5 w-3.5 shrink-0" />;
    case "diagram":
      return <GitBranch className="h-3.5 w-3.5 shrink-0" />;
    case "glossary":
      return <BookOpen className="h-3.5 w-3.5 shrink-0" />;
    case "plan":
      return <ClipboardList className="h-3.5 w-3.5 shrink-0" />;

    case "question":
      return <HelpCircle className="h-3.5 w-3.5 shrink-0" />;
    default:
      return null;
  }
}

type DropPosition = "before" | "inside" | "after";

interface DropHint {
  readonly targetId: string;
  readonly position: DropPosition;
}

function OutlineRow({
  node,
  depth,
  activePhase,
  selectedView,
  requiredPhases,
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
  readonly activePhase: PhaseId;
  readonly selectedView: PhaseViewTarget;
  readonly requiredPhases: ReadonlySet<PhaseId>;
  readonly selectionMode: boolean;
  readonly selectedKeys: ReadonlySet<string>;
  readonly onToggleSelection: (
    key: string,
    modifiers?: { readonly shiftKey?: boolean; readonly multiKey?: boolean },
  ) => void;
  readonly collapsedNodes: ReadonlySet<string>;
  readonly onToggle: (id: string) => void;
  readonly onSelect: (phase: PhaseId, target: PhaseViewTarget) => void;
  readonly onNewPage?: (phase: PhaseId) => void;
  readonly onRemovePhase: (phase: PhaseId) => void;
  readonly onDeletePage: (slug: string) => void;
  readonly onContextMenuNode: (e: React.MouseEvent, node: OutlineNode) => void;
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
  const isActive = isNodeActive(node, activePhase, selectedView);
  const canRemovePhase = node.kind === "phase" && !requiredPhases.has(node.phase);
  const deletablePageSlug =
    node.kind === "page" && node.target?.kind === "page" ? node.target.slug : null;
  const selectableKey = canRemovePhase
    ? `phase:${node.phase}`
    : deletablePageSlug
      ? `page:${deletablePageSlug}`
      : null;
  const isSelected = selectableKey ? selectedKeys.has(selectableKey) : false;
  const isDraggablePage = !selectionMode && deletablePageSlug !== null;
  const isBeingDragged =
    deletablePageSlug !== null && draggingSlug === deletablePageSlug;
  const isDropTarget = dropHint?.targetId === node.id;
  const dropPos = isDropTarget ? dropHint.position : null;

  const computeDropPosition = (e: DragEvent<HTMLDivElement>): DropPosition => {
    if (node.kind === "phase") return "inside";
    const rect = e.currentTarget.getBoundingClientRect();
    const relY = (e.clientY - rect.top) / Math.max(1, rect.height);
    if (relY < 0.28) return "before";
    if (relY > 0.72) return "after";
    return "inside";
  };

  return (
    <div>
      <div
        draggable={isDraggablePage}
        data-atelier-page-slug={deletablePageSlug ?? undefined}
        data-atelier-phase-row={node.kind === "phase" ? node.phase : undefined}
        onDragStart={(e) => {
          if (!deletablePageSlug) return;
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", deletablePageSlug);
          onDragStartPage(deletablePageSlug);
        }}
        onDragOver={(e) => {
          if (!draggingSlug || !canDropOnNode(node)) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
          onDragOverNode(node, computeDropPosition(e));
        }}
        onDrop={(e) => {
          if (!draggingSlug || !canDropOnNode(node)) return;
          e.preventDefault();
          e.stopPropagation();
          onDropOnNode(node, computeDropPosition(e));
        }}
        onDragEnd={onDragEndPage}
        onContextMenu={(e) => {
          if (node.kind !== "phase" && node.kind !== "page") return;
          e.preventDefault();
          e.stopPropagation();
          onContextMenuNode(e, node);
        }}
        style={{
          paddingLeft: `${depth * 12 + 6}px`,
          ...(isBeingDragged ? { opacity: 0.45 } : {}),
          ...(isActive || isSelected
            ? {
                backgroundColor: "var(--accent-subtle)",
                color: "var(--text-default)",
                boxShadow: "inset 2px 0 0 var(--accent-bg)",
                borderLeft: "2px solid var(--accent-bg)",
              }
            : {}),
          ...(dropPos === "before"
            ? { borderTop: "2px solid var(--accent-bg)" }
            : dropPos === "after"
              ? { borderBottom: "2px solid var(--accent-bg)" }
              : dropPos === "inside"
                ? {
                    backgroundColor: "var(--accent-subtle)",
                    outline: "1.5px solid var(--accent-bg)",
                    outlineOffset: "-1px",
                  }
                : {}),
        }}
        onClick={(e: MouseEvent) => {
          const multiKey = e.ctrlKey || e.metaKey;
          const shiftKey = e.shiftKey;
          if (selectableKey && (selectionMode || multiKey || shiftKey)) {
            if (shiftKey) e.preventDefault();
            onToggleSelection(selectableKey, { shiftKey, multiKey });
            return;
          }
          if (node.target) onSelect(node.phase, node.target);
          else if (hasChildren) onToggle(node.id);
        }}
        className={`group flex cursor-pointer select-none items-center justify-between gap-1.5 py-1.5 pr-2 text-xs transition ${
          isActive
            ? "font-semibold"
            : node.kind === "phase"
              ? "font-semibold hover:opacity-80"
              : "at-text-support hover:opacity-80"
        }`}
      >
        <div className="flex min-w-0 items-center gap-1.5">
          {hasChildren ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onToggle(node.id);
              }}
              className="flex h-4 w-4 shrink-0 items-center justify-center opacity-70 hover:opacity-100"
              aria-label={isCollapsed ? "Expand" : "Collapse"}
            >
              {isCollapsed ? (
                <ChevronRight className="h-3 w-3" />
              ) : (
                <ChevronDown className="h-3 w-3" />
              )}
            </button>
          ) : (
            <span className="inline-block h-4 w-4 shrink-0" />
          )}
          {selectionMode && selectableKey && (
            <input
              type="checkbox"
              checked={isSelected}
              onChange={() => onToggleSelection(selectableKey)}
              onClick={(e) => e.stopPropagation()}
              aria-label={`Select ${node.label}`}
              className="h-3.5 w-3.5 shrink-0 cursor-pointer accent-sky-500"
            />
          )}
          {isDraggablePage && (
            <GripVertical className="at-text-muted -ml-1 h-3 w-3 shrink-0 cursor-grab opacity-0 transition group-hover:opacity-60" />
          )}
          <NodeIcon kind={node.kind} expanded={hasChildren && !isCollapsed} />
          <span className="truncate">{node.label}</span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {!selectionMode && node.kind === "phase" && onNewPage && (
            <button
              type="button"
              title={`New page in ${node.label}`}
              aria-label={`New page in ${node.label}`}
              onClick={(e) => {
                e.stopPropagation();
                onNewPage(node.phase);
              }}
              className="at-text-muted hidden p-0.5 hover:opacity-100 group-hover:inline-flex"
            >
              <Plus className="h-3 w-3" />
            </button>
          )}
          {!selectionMode && canRemovePhase && (
            <button
              type="button"
              title={`Remove optional phase ${node.label}`}
              aria-label={`Remove optional phase ${node.label}`}
              onClick={(e) => {
                e.stopPropagation();
                onRemovePhase(node.phase);
              }}
              className="at-text-muted hidden p-0.5 hover:text-red-400 group-hover:inline-flex"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          )}
          {!selectionMode && deletablePageSlug && (
            <button
              type="button"
              title={`Delete ${node.label}`}
              aria-label={`Delete ${node.label}`}
              onClick={(e) => {
                e.stopPropagation();
                onDeletePage(deletablePageSlug);
              }}
              className="at-text-muted hidden p-0.5 hover:text-red-400 group-hover:inline-flex"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          )}
          {node.badge && (
            <span
              className="at-subtle shrink-0 border px-1 py-0.2 font-mono text-[10px]"
              style={
                node.badgeWarning
                  ? {
                      backgroundColor: "var(--warn-subtle)",
                      borderColor: "var(--warn-border)",
                      color: "var(--warn-text)",
                    }
                  : !isActive && node.badgePositive
                    ? {
                        backgroundColor: "var(--positive-subtle)",
                        color: "var(--positive-text)",
                      }
                    : undefined
              }
            >
              {node.badge}
            </span>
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
              activePhase={activePhase}
              selectedView={selectedView}
              requiredPhases={requiredPhases}
              selectionMode={selectionMode}
              selectedKeys={selectedKeys}
              onToggleSelection={onToggleSelection}
              collapsedNodes={collapsedNodes}
              onToggle={onToggle}
              onSelect={onSelect}
              {...(onNewPage ? { onNewPage } : {})}
              onRemovePhase={onRemovePhase}
              onDeletePage={onDeletePage}
              onContextMenuNode={onContextMenuNode}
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

interface PhaseOutlineProps {
  readonly snapshot: ClientSnapshot;
  readonly enabledPhases: readonly PhaseId[];
  readonly activePhase: PhaseId;
  readonly selectedView: PhaseViewTarget;
  readonly onSelect: (phase: PhaseId, target: PhaseViewTarget) => void;
  readonly onEnablePhase: (phase: PhaseId) => void;
  readonly onRemovePhase: (phase: PhaseId) => void;
  readonly onDeletePage: (slug: string) => void;
  readonly onBatchDelete: (items: {
    readonly pages: readonly string[];
    readonly phases: readonly PhaseId[];
  }) => void;
  readonly onBatchMerge?: (pages: readonly string[]) => void;
  readonly onMovePage?: (input: {
    readonly slug: string;
    readonly phase: PhaseId;
    readonly parentSlug?: string | null;
    readonly position: number;
  }) => void;
  readonly onSelectInitiative: (id: string) => void;
  readonly onNewInitiative: () => void;
  readonly onNewPage?: (phase: PhaseId) => void;
  readonly onGrillPage?: (slug: string) => void;
  readonly onGrillPhase?: (phase: PhaseId) => void;
  readonly onAlignPhase?: (phase: PhaseId) => void;
  readonly onAlignPage?: (slug: string) => void;
  readonly onDeleteInitiative: (id: string) => void;
  readonly docsReport?: DocsExplorerReport | null;
  readonly collapsed: boolean;
}

interface SidebarContextMenuItem {
  readonly label: string;
  readonly icon?: ReactNode;
  readonly danger?: boolean;
  readonly onSelect: () => void;
}

export function PhaseOutline({
  snapshot,
  enabledPhases,
  activePhase,
  selectedView,
  onSelect,
  onEnablePhase,
  onRemovePhase,
  onDeletePage,
  onBatchDelete,
  onBatchMerge,
  onMovePage,
  onSelectInitiative,
  onNewInitiative,
  onNewPage,
  onGrillPage,
  onGrillPhase,
  onAlignPhase,
  onAlignPage,
  onDeleteInitiative,
  docsReport,
  collapsed,
}: PhaseOutlineProps) {
  const requiredPhases = new Set<PhaseId>(
    snapshot.playbook.requiredPhases ?? ["discover", "plan"],
  );
  const outlineStorageKey = `outline-collapsed:${snapshot.activeInitiativeId}`;
  const [collapsedNodes, setCollapsedNodes] = useState<Set<string>>(() => {
    const stored = readUiState<string[] | null>(outlineStorageKey, null);
    const initial = new Set<string>(
      Array.isArray(stored)
        ? stored
        : snapshot.pages
            .filter((p) => Boolean(p.parentSlug))
            .map((p) => `page-${p.parentSlug}`),
    );
    if (selectedView.kind === "page") {
      const bySlug = new Map(snapshot.pages.map((p) => [p.slug, p]));
      const seen = new Set<string>();
      let cur = bySlug.get(selectedView.slug);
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

  // Auto-expand ancestor tree nodes whenever navigation lands on a nested page (including reload & back/forward)
  useEffect(() => {
    if (selectedView.kind !== "page") return;
    const bySlug = new Map(snapshot.pages.map((p) => [p.slug, p]));
    const ancestorsToExpand: string[] = [];
    const seen = new Set<string>();
    let cur = bySlug.get(selectedView.slug);
    if (cur) {
      ancestorsToExpand.push(`phase-${cur.phase}`);
    }
    while (cur?.parentSlug && !seen.has(cur.parentSlug)) {
      seen.add(cur.parentSlug);
      ancestorsToExpand.push(`page-${cur.parentSlug}`);
      cur = bySlug.get(cur.parentSlug);
    }
    if (ancestorsToExpand.length === 0) return;
    setCollapsedNodes((prev) => {
      let changed = false;
      for (const id of ancestorsToExpand) {
        if (prev.has(id)) {
          changed = true;
          break;
        }
      }
      if (!changed) return prev;
      const next = new Set(prev);
      for (const id of ancestorsToExpand) next.delete(id);
      return next;
    });
  }, [selectedView, snapshot.pages]);
  const [activeInitiativeExpanded, setActiveInitiativeExpanded] =
    usePersistedState<boolean>(
      "active-initiative-expanded",
      true,
      (v): v is boolean => typeof v === "boolean",
    );
  const [docsExpanded, setDocsExpanded] = usePersistedState<boolean>(
    "outline-docs-expanded",
    true,
  );
  const [collapsedDocDirs, setCollapsedDocDirs] = useState<
    Record<string, boolean>
  >({});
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

  const openContextMenu = (
    e: React.MouseEvent,
    items: readonly SidebarContextMenuItem[],
  ) => {
    if (items.length === 0) return;
    const menuWidth = 200;
    const menuHeight = items.length * 32 + 12;
    const x = Math.min(e.clientX, window.innerWidth - menuWidth - 8);
    const y = Math.min(e.clientY, window.innerHeight - menuHeight - 8);
    setContextMenu({ x: Math.max(8, x), y: Math.max(8, y), items });
  };

  const handleNodeContextMenu = (e: React.MouseEvent, node: OutlineNode) => {
    const items: SidebarContextMenuItem[] = [];
    if (node.kind === "phase") {
      if (onGrillPhase) {
        items.push({
          label: `Grill "${node.label}"`,
          icon: <Flame className="h-3.5 w-3.5 shrink-0 text-orange-500" />,
          onSelect: () => onGrillPhase(node.phase),
        });
      }
      if (onAlignPhase && node.phase !== "discover") {
        items.push({
          label: `Align "${node.label}"`,
          icon: <RefreshCw className="h-3.5 w-3.5 shrink-0 opacity-75" />,
          onSelect: () => onAlignPhase(node.phase),
        });
      }
      if (onNewPage) {
        items.push({
          label: `New page in "${node.label}"`,
          icon: <Plus className="h-3.5 w-3.5 shrink-0 opacity-75" />,
          onSelect: () => onNewPage(node.phase),
        });
      }
      if (!requiredPhases.has(node.phase)) {
        const key = `phase:${node.phase}`;
        items.push({
          label: selectedKeys.has(key) ? "Deselect phase" : "Select phase",
          icon: <CheckSquare className="h-3.5 w-3.5 shrink-0 opacity-75" />,
          onSelect: () => toggleSelection(key),
        });
        items.push({
          label: `Remove "${node.label}"`,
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
        onSelect: () => onSelect(node.phase, { kind: "page", slug }),
      });
      if (onGrillPage) {
        items.push({
          label: `Grill "${node.label}"`,
          icon: <Flame className="h-3.5 w-3.5 shrink-0 text-orange-500" />,
          onSelect: () => onGrillPage(slug),
        });
      }
      if (onAlignPage) {
        items.push({
          label: `Align "${node.label}"`,
          icon: <RefreshCw className="h-3.5 w-3.5 shrink-0 opacity-75" />,
          onSelect: () => onAlignPage(slug),
        });
      }
      if (onNewPage) {
        items.push({
          label: `New page in "${node.phase}"`,
          icon: <Plus className="h-3.5 w-3.5 shrink-0 opacity-75" />,
          onSelect: () => onNewPage(node.phase),
        });
      }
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
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => new Set());
  const lastAnchorKeyRef = useRef<string | null>(null);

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
  const [draggingSlug, setDraggingSlug] = useState<string | null>(null);
  const [dropHint, setDropHint] = useState<DropHint | null>(null);

  const isDescendantOf = (candidateSlug: string, ancestorSlug: string): boolean => {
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

    const dragged = snapshot.pages.find((p) => p.slug === draggingSlug);
    if (!dragged) {
      setDraggingSlug(null);
      setDropHint(null);
      return;
    }

    if (node.kind === "phase") {
      const rootSiblings = snapshot.pages
        .filter(
          (p) =>
            p.slug !== draggingSlug &&
            p.phase === node.phase &&
            !p.parentSlug,
        )
        .sort((a, b) => a.order - b.order || a.slug.localeCompare(b.slug));
      onMovePage({
        slug: draggingSlug,
        phase: node.phase,
        parentSlug: null,
        position: rootSiblings.length,
      });
    } else if (node.kind === "page" && node.target?.kind === "page") {
      const targetSlug = node.target.slug;
      const targetDoc = snapshot.pages.find((p) => p.slug === targetSlug);
      if (targetDoc) {
        if (position === "inside") {
          const childSiblings = snapshot.pages
            .filter(
              (p) =>
                p.slug !== draggingSlug &&
                p.phase === targetDoc.phase &&
                p.parentSlug === targetDoc.slug,
            )
            .sort((a, b) => a.order - b.order || a.slug.localeCompare(b.slug));
          onMovePage({
            slug: draggingSlug,
            phase: targetDoc.phase,
            parentSlug: targetDoc.slug,
            position: childSiblings.length,
          });
        } else {
          const targetParent = targetDoc.parentSlug ?? null;
          const siblings = snapshot.pages
            .filter(
              (p) =>
                p.slug !== draggingSlug &&
                p.phase === targetDoc.phase &&
                (p.parentSlug ?? null) === targetParent,
            )
            .sort((a, b) => a.order - b.order || a.slug.localeCompare(b.slug));
          const targetIdx = siblings.findIndex((p) => p.slug === targetDoc.slug);
          const nextPos =
            targetIdx < 0
              ? siblings.length
              : position === "before"
                ? targetIdx
                : targetIdx + 1;
          onMovePage({
            slug: draggingSlug,
            phase: targetDoc.phase,
            parentSlug: targetParent,
            position: nextPos,
          });
        }
      }
    }

    setDraggingSlug(null);
    setDropHint(null);
  };

  const { enabled, disabled } = buildInitiativeTree(snapshot, enabledPhases);
  const filteredEnabled = enabled;

  const renderDocsTreeNodes = (
    nodes: readonly DocsTreeNode[],
    depth = 0,
  ): React.ReactNode =>
    nodes.map((node) => {
      if (node.kind === "dir") {
        const isOpen = !(collapsedDocDirs[node.path] ?? false);
        const isIndexActive =
          Boolean(node.indexDocPath) &&
          selectedView.kind === "docs" &&
          selectedView.docPath === node.indexDocPath;
        return (
          <div key={`doc-dir:${node.path}`}>
            <div
              onClick={() => {
                if (node.indexDocPath) {
                  onSelect(activePhase, {
                    kind: "docs",
                    docPath: node.indexDocPath,
                  });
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
                aria-label={isOpen ? `Collapse ${node.label}` : `Expand ${node.label}`}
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
        selectedView.kind === "docs" &&
        (selectedView.docPath === node.path ||
          (!selectedView.docPath &&
            node.path.toLowerCase() === "readme.md"));
      return (
        <button
          key={`doc-file:${node.path}`}
          type="button"
          onClick={() =>
            onSelect(activePhase, { kind: "docs", docPath: node.path })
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

  // Ordered list of currently visible selectable keys for Shift+Click range selection
  const visibleSelectableKeys: string[] = [];
  const collectVisibleSelectable = (nodes: readonly OutlineNode[]) => {
    for (const n of nodes) {
      const canRemove = n.kind === "phase" && !requiredPhases.has(n.phase);
      const pageSlug =
        n.kind === "page" && n.target?.kind === "page" ? n.target.slug : null;
      const key = canRemove
        ? `phase:${n.phase}`
        : pageSlug
          ? `page:${pageSlug}`
          : null;
      if (key) visibleSelectableKeys.push(key);
      if (n.children && n.children.length > 0 && !collapsedNodes.has(n.id)) {
        collectVisibleSelectable(n.children);
      }
    }
  };
  collectVisibleSelectable(filteredEnabled);

  const toggleSelection = (
    key: string,
    modifiers?: { readonly shiftKey?: boolean; readonly multiKey?: boolean },
  ) => {
    const activePageKey =
      selectedView.kind === "page" ? `page:${selectedView.slug}` : null;
    if (!selectionMode) {
      setSelectionMode(true);
    }

    if (modifiers?.shiftKey) {
      const anchor = lastAnchorKeyRef.current ?? activePageKey ?? key;
      const startIdx = visibleSelectableKeys.indexOf(anchor);
      const endIdx = visibleSelectableKeys.indexOf(key);
      if (startIdx >= 0 && endIdx >= 0) {
        const [lo, hi] =
          startIdx <= endIdx ? [startIdx, endIdx] : [endIdx, startIdx];
        const range = visibleSelectableKeys.slice(lo, hi + 1);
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
      // When entering selection mode via Ctrl/Cmd+Click from a single open page, include the active page too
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
    const pages: string[] = [];
    const phases: PhaseId[] = [];
    for (const key of selectedKeys) {
      if (key.startsWith("page:")) pages.push(key.slice(5));
      else if (key.startsWith("phase:")) phases.push(key.slice(6) as PhaseId);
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

  if (collapsed) {
    return (
      <div className="flex flex-1 flex-col items-center gap-1 overflow-y-auto p-1.5">
        {snapshot.initiatives.map((init) => {
          const isActive = init.id === snapshot.activeInitiativeId;
          return (
            <button
              key={init.id}
              type="button"
              title={init.title}
              onClick={() => onSelectInitiative(init.id)}
              className={`flex h-8 w-8 items-center justify-center text-xs font-bold ${
                isActive ? "at-btn-primary" : "at-btn-secondary"
              }`}
            >
              {init.title.slice(0, 1).toUpperCase()}
            </button>
          );
        })}
        <button
          type="button"
          title="New initiative"
          onClick={onNewInitiative}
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
          onClick={onNewInitiative}
          title="New initiative"
          aria-label="New initiative"
          className="at-btn-secondary inline-flex h-6 w-6 shrink-0 items-center justify-center"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto py-1.5">
        {snapshot.initiatives.map((init) => {
          const isActiveInit = init.id === snapshot.activeInitiativeId;
          const isOverviewSelected =
            isActiveInit && selectedView.kind === "initiative-overview";

          return (
            <div key={init.id} className="mb-1">
              {/* Initiative root node (depth 0) */}
              <div
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  const items: SidebarContextMenuItem[] = [
                    {
                      label: "Open overview",
                      icon: <Briefcase className="h-3.5 w-3.5 shrink-0 opacity-75" />,
                      onSelect: () => {
                        if (isActiveInit) {
                          onSelect(activePhase, { kind: "initiative-overview" });
                        } else {
                          onSelectInitiative(init.id);
                        }
                        setActiveInitiativeExpanded(true);
                      },
                    },
                    {
                      label: "New initiative",
                      icon: <Plus className="h-3.5 w-3.5 shrink-0 opacity-75" />,
                      onSelect: onNewInitiative,
                    },
                  ];
                  if (snapshot.initiatives.length > 1) {
                    items.push({
                      label: "Delete initiative",
                      icon: <Trash2 className="h-3.5 w-3.5 shrink-0" />,
                      danger: true,
                      onSelect: () => onDeleteInitiative(init.id),
                    });
                  }
                  openContextMenu(e, items);
                }}
                onClick={() => {
                  if (isActiveInit) {
                    onSelect(activePhase, { kind: "initiative-overview" });
                    setActiveInitiativeExpanded(true);
                  } else {
                    onSelectInitiative(init.id);
                    setActiveInitiativeExpanded(true);
                  }
                }}
                className={`group flex cursor-pointer items-center justify-between gap-1.5 px-2 py-1.5 text-xs transition ${
                  isOverviewSelected
                    ? "at-btn-primary font-bold"
                    : isActiveInit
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
                      if (isActiveInit) {
                        setActiveInitiativeExpanded((v) => !v);
                      } else {
                        onSelectInitiative(init.id);
                        setActiveInitiativeExpanded(true);
                      }
                    }}
                    className="p-0.5 opacity-70 hover:opacity-100"
                    aria-label={
                      isActiveInit && activeInitiativeExpanded
                        ? "Collapse initiative"
                        : "Expand initiative"
                    }
                  >
                    {isActiveInit && activeInitiativeExpanded ? (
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

              {/* Phases & documents nested directly inside the active initiative (depth 1+) */}
              {isActiveInit && activeInitiativeExpanded && (
                <div className="at-border-subtle ml-3 border-l pl-0.5">
                  {/* Dedicated initiative-level Atelier Impact report (separate from templates/phases) */}
                  {true && (
                    <div
                      onClick={() => onSelect(activePhase, { kind: "impact-report" })}
                      style={
                        selectedView.kind === "impact-report"
                          ? {
                              backgroundColor: "var(--accent-subtle)",
                              color: "var(--text-default)",
                              boxShadow: "inset 2px 0 0 var(--accent-bg)",
                              borderLeft: "2px solid var(--accent-bg)",
                            }
                          : undefined
                      }
                      className={`flex cursor-pointer items-center justify-between gap-1.5 py-1.5 pl-2 pr-2 text-xs transition ${
                        selectedView.kind === "impact-report"
                          ? "font-semibold"
                          : "at-text-support font-medium hover:opacity-80"
                      }`}
                      data-atelier-component="impact-report-nav"
                    >
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span className="inline-block h-4 w-4 shrink-0" />
                        <BarChart3 className="h-3.5 w-3.5 shrink-0" style={{ color: "var(--accent-text)" }} />
                        <span className="truncate">Atelier Impact</span>
                      </div>
                      {snapshot.impactReport && (
                        <span
                          className="at-subtle shrink-0 border px-1 py-0.2 font-mono text-[10px]"
                          style={
                            snapshot.impactReport.verdict === "validated"
                              ? {
                                  backgroundColor: "var(--positive-subtle)",
                                  color: "var(--positive-text)",
                                }
                              : snapshot.impactReport.verdict === "partial"
                                ? {
                                    backgroundColor: "var(--warn-subtle)",
                                    borderColor: "var(--warn-border)",
                                    color: "var(--warn-text)",
                                  }
                                : undefined
                          }
                        >
                          {snapshot.impactReport.metCount}/{snapshot.impactReport.evaluatedCount}
                        </span>
                      )}
                    </div>
                  )}
                  <div>
                    <div
                      onClick={() => onSelect(activePhase, { kind: "iterations" })}
                      style={
                        selectedView.kind === "iterations" && !selectedView.iterationId
                          ? {
                              backgroundColor: "var(--accent-subtle)",
                              color: "var(--text-default)",
                              boxShadow: "inset 2px 0 0 var(--accent-bg)",
                              borderLeft: "2px solid var(--accent-bg)",
                            }
                          : undefined
                      }
                      className={`flex cursor-pointer items-center justify-between gap-1.5 py-1.5 pl-2 pr-2 text-xs transition ${
                        selectedView.kind === "iterations" && !selectedView.iterationId
                          ? "font-semibold"
                          : "at-text-support font-medium hover:opacity-80"
                      }`}
                      data-atelier-component="iterations-history-nav"
                    >
                      <div className="flex min-w-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleNode("grp-iterations-history");
                          }}
                          className="at-text-muted flex h-4 w-4 shrink-0 items-center justify-center hover:opacity-80"
                          aria-label="Toggle iterations"
                        >
                          {(snapshot.iterations?.length ?? 0) > 0 ? (
                            collapsedNodes.has("grp-iterations-history") ? (
                              <ChevronRight className="h-3 w-3" />
                            ) : (
                              <ChevronDown className="h-3 w-3" />
                            )
                          ) : null}
                        </button>
                        <Archive className="h-3.5 w-3.5 shrink-0" style={{ color: "var(--accent-text)" }} />
                        <span className="truncate">Iterations / History</span>
                      </div>
                      {(snapshot.iterations?.length ?? 0) > 0 && (
                        <span className="at-subtle shrink-0 border px-1 py-0.2 font-mono text-[10px]">
                          {snapshot.iterations.length}
                        </span>
                      )}
                    </div>
                    {!collapsedNodes.has("grp-iterations-history") &&
                      (snapshot.iterations?.length ?? 0) > 0 && (
                        <div className="at-border-subtle ml-4 border-l pl-1">
                          {[...snapshot.iterations]
                            .sort((a, b) => b.number - a.number)
                            .map((iter) => {
                              const iterKey = `iter-${iter.id}`;
                              const iterCollapsed = collapsedNodes.has(iterKey);
                              const iterPages = [
                                ...iter.problems,
                                ...iter.decisionsAndBets,
                                ...iter.modelAndDesign,
                                ...iter.executedPlan,
                              ];
                              const isIterActive =
                                selectedView.kind === "iterations" &&
                                selectedView.iterationId === iter.id &&
                                !selectedView.archivePhase &&
                                !selectedView.pageSlug;
                              return (
                                <div key={iter.id}>
                                  <div
                                    onClick={() =>
                                      onSelect(activePhase, {
                                        kind: "iterations",
                                        iterationId: iter.id,
                                      })
                                    }
                                    style={
                                      isIterActive
                                        ? {
                                            backgroundColor: "var(--accent-subtle)",
                                            color: "var(--text-default)",
                                            boxShadow: "inset 2px 0 0 var(--accent-bg)",
                                          }
                                        : undefined
                                    }
                                    className={`flex cursor-pointer items-center justify-between gap-1 py-1 pl-1 pr-2 text-xs transition ${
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
                                          toggleNode(iterKey);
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
                                      {iterPages.length}
                                    </span>
                                  </div>
                                  {!iterCollapsed && (
                                    <div className="at-border-subtle ml-3.5 border-l pl-1">
                                      {(
                                        [
                                          { id: "discover", label: "1. Discover", pages: iter.problems },
                                          { id: "discuss", label: "2. Discuss & Decide", pages: iter.decisionsAndBets },
                                          { id: "model", label: "3. Model & Design", pages: iter.modelAndDesign },
                                          { id: "plan", label: "4. Plan", pages: iter.executedPlan },
                                        ] as const
                                      )
                                        .filter((g) => g.pages.length > 0)
                                        .map((group) => {
                                          const groupKey = `${iterKey}-${group.id}`;
                                          const groupCollapsed = collapsedNodes.has(groupKey);
                                          const isGroupActive =
                                            selectedView.kind === "iterations" &&
                                            selectedView.iterationId === iter.id &&
                                            selectedView.archivePhase === group.id &&
                                            !selectedView.pageSlug;
                                          return (
                                            <div key={group.id}>
                                              <div
                                                onClick={() =>
                                                  onSelect(activePhase, {
                                                    kind: "iterations",
                                                    iterationId: iter.id,
                                                    archivePhase: group.id,
                                                  })
                                                }
                                                style={
                                                  isGroupActive
                                                    ? {
                                                        backgroundColor: "var(--accent-subtle)",
                                                        color: "var(--text-default)",
                                                        boxShadow: "inset 2px 0 0 var(--accent-bg)",
                                                      }
                                                    : undefined
                                                }
                                                className={`flex cursor-pointer items-center justify-between gap-1 py-1 pl-1 pr-2 text-[11px] transition ${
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
                                                  <span className="truncate">{group.label}</span>
                                                </div>
                                                <span className="shrink-0 font-mono text-[10px]">
                                                  {group.pages.length}
                                                </span>
                                              </div>
                                              {!groupCollapsed && (
                                                <div className="at-border-subtle ml-3 border-l pl-1">
                                                  {group.pages.map((p) => {
                                                    const isPageActive =
                                                      selectedView.kind === "iterations" &&
                                                      selectedView.iterationId === iter.id &&
                                                      selectedView.pageSlug === p.slug;
                                                    return (
                                                      <div
                                                        key={p.slug}
                                                        onClick={() =>
                                                          onSelect(activePhase, {
                                                            kind: "iterations",
                                                            iterationId: iter.id,
                                                            pageSlug: p.slug,
                                                          })
                                                        }
                                                        style={
                                                          isPageActive
                                                            ? {
                                                                backgroundColor: "var(--accent-subtle)",
                                                                color: "var(--text-default)",
                                                                boxShadow: "inset 2px 0 0 var(--accent-bg)",
                                                              }
                                                            : undefined
                                                        }
                                                        className={`flex cursor-pointer items-center gap-1.5 py-1 pl-2 pr-2 text-[11px] transition ${
                                                          isPageActive
                                                            ? "font-semibold"
                                                            : "at-text-support hover:opacity-80"
                                                        }`}
                                                      >
                                                        <FileText className="at-text-muted h-3 w-3 shrink-0" />
                                                        <span className="truncate">{p.title}</span>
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
                              );
                            })}
                        </div>
                      )}
                  </div>

                  {filteredEnabled.length === 0 ? (
                    <div className="at-text-muted px-3 py-2 text-xs">
                      No matching items.
                    </div>
                  ) : (
                    filteredEnabled.map((node) => (
                      <OutlineRow
                        key={node.id}
                        node={node}
                        depth={1}
                        activePhase={activePhase}
                        selectedView={selectedView}
                        requiredPhases={requiredPhases}
                        selectionMode={selectionMode}
                        selectedKeys={selectedKeys}
                        onToggleSelection={toggleSelection}
                        collapsedNodes={collapsedNodes}
                        onToggle={toggleNode}
                        onSelect={onSelect}
                        {...(onNewPage ? { onNewPage } : {})}
                        onRemovePhase={onRemovePhase}
                        onDeletePage={onDeletePage}
                        onContextMenuNode={handleNodeContextMenu}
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
                    ))
                  )}

                  {disabled.length > 0 && (
                    <div className="mt-1 space-y-1 px-2 pb-1">
                      {disabled.map((pbPhase) => (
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
                </div>
              )}
            </div>
          );
        })}

        {docsReport?.configured && docsReport.tree.length > 0 && (
          <div className="at-border-subtle mt-2 border-t pt-2">
            <div
              onClick={() => {
                onSelect(activePhase, { kind: "docs" });
                setDocsExpanded(true);
              }}
              className={`flex cursor-pointer items-center justify-between gap-1.5 px-2 py-1.5 text-xs transition ${
                selectedView.kind === "docs" &&
                (!selectedView.docPath ||
                  selectedView.docPath.toLowerCase() === "readme.md")
                  ? "at-btn-primary font-bold"
                  : selectedView.kind === "docs"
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
                    docsExpanded ? "Collapse documentation" : "Expand documentation"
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
                title="Merge selected pages into one cohesive document with the agent"
                className="at-btn-primary inline-flex items-center gap-1 px-2 py-0.5 font-semibold"
              >
                <GitMerge className="h-3 w-3" />
                Merge ({selectedPageSlugs.length})
              </button>
            )}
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
          </div>
        </div>
      )}

      {contextMenu && (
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
