import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileCode2,
  Folder,
  FolderOpen,
  Layers,
  MessageSquare,
  MessageSquarePlus,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import type {
  CodebaseDirNode,
  CodebaseExplorerReport,
  CodebaseFileNode,
  CodebaseSymbolKind,
  CodebaseTargetTreeNode,
  CodebaseTreeNode,
  Comment,
  CommentTarget,
} from "../../../../model/index.ts";
import { emitSignal } from "../api.ts";
import { MarkdownViewer } from "./MarkdownViewer.tsx";

type Selection =
  | { kind: "layer"; layerId: string }
  | { kind: "dir"; layerId: string; relPath: string }
  | { kind: "file"; layerId: string; relPath: string }
  | { kind: "symbol"; layerId: string; relPath: string; symbol: string }
  | { kind: "target-node"; layerId: string; relPath: string };

const KIND_BADGE: Record<CodebaseSymbolKind, string> = {
  type: "T",
  interface: "I",
  const: "C",
  function: "fn",
  class: "cl",
};

function fenceLanguageForFile(relPath: string): string {
  if (relPath.endsWith(".py")) return "python";
  if (relPath.endsWith(".go")) return "go";
  if (relPath.endsWith(".rs")) return "rust";
  if (relPath.endsWith(".java")) return "java";
  if (relPath.endsWith(".kt")) return "kotlin";
  if (relPath.endsWith(".cs")) return "csharp";
  if (relPath.endsWith(".rb")) return "ruby";
  if (relPath.endsWith(".swift")) return "swift";
  if (relPath.endsWith(".js") || relPath.endsWith(".jsx")) return "js";
  if (relPath.endsWith(".ts") || relPath.endsWith(".tsx")) return "ts";
  return "text";
}

function countStats(nodes: readonly CodebaseTreeNode[]): {
  files: number;
  gapFiles: number;
} {
  let files = 0;
  let gapFiles = 0;
  for (const node of nodes) {
    if (node.kind === "file") {
      files += 1;
      if (node.gaps.length > 0) gapFiles += 1;
    } else {
      const sub = countStats(node.children);
      files += sub.files;
      gapFiles += sub.gapFiles;
    }
  }
  return { files, gapFiles };
}

function countTargetStats(nodes: readonly CodebaseTargetTreeNode[]): {
  total: number;
  missing: number;
} {
  let total = 0;
  let missing = 0;
  for (const node of nodes) {
    if (node.kind === "file" || !node.children || node.children.length === 0) {
      total += 1;
      if (node.status === "missing") missing += 1;
    } else {
      const sub = countTargetStats(node.children);
      total += sub.total;
      missing += sub.missing;
    }
  }
  return { total, missing };
}

function filterTreeGapsOnly(
  nodes: readonly CodebaseTreeNode[],
): CodebaseTreeNode[] {
  const out: CodebaseTreeNode[] = [];
  for (const node of nodes) {
    if (node.kind === "file") {
      if (node.gaps.length > 0) out.push(node);
    } else {
      const children = filterTreeGapsOnly(node.children);
      if (children.length > 0) out.push({ ...node, children });
    }
  }
  return out;
}

function filterTargetGapsOnly(
  nodes: readonly CodebaseTargetTreeNode[],
): CodebaseTargetTreeNode[] {
  const out: CodebaseTargetTreeNode[] = [];
  for (const node of nodes) {
    if (node.kind === "file" || !node.children || node.children.length === 0) {
      if (node.status === "missing") out.push(node);
    } else {
      const children = filterTargetGapsOnly(node.children);
      if (children.length > 0 || node.status === "missing") {
        out.push({ ...node, children });
      }
    }
  }
  return out;
}

function findDir(
  nodes: readonly CodebaseTreeNode[],
  relPath: string,
): CodebaseDirNode | null {
  for (const node of nodes) {
    if (node.kind === "dir") {
      if (node.relPath === relPath) return node;
      const hit = findDir(node.children, relPath);
      if (hit) return hit;
    }
  }
  return null;
}

function findFile(
  nodes: readonly CodebaseTreeNode[],
  relPath: string,
): CodebaseFileNode | null {
  for (const node of nodes) {
    if (node.kind === "file") {
      if (node.relPath === relPath) return node;
    } else {
      const hit = findFile(node.children, relPath);
      if (hit) return hit;
    }
  }
  return null;
}

function findTargetNode(
  nodes: readonly CodebaseTargetTreeNode[],
  relPath: string,
): CodebaseTargetTreeNode | null {
  for (const node of nodes) {
    if (node.relPath === relPath) return node;
    if (node.children) {
      const hit = findTargetNode(node.children, relPath);
      if (hit) return hit;
    }
  }
  return null;
}

function collectFiles(
  nodes: readonly CodebaseTreeNode[],
): readonly CodebaseFileNode[] {
  const out: CodebaseFileNode[] = [];
  for (const node of nodes) {
    if (node.kind === "file") out.push(node);
    else out.push(...collectFiles(node.children));
  }
  return out;
}

export interface CodebaseExplorerProps {
  readonly pageSlug: string;
  readonly layer?: string;
  readonly comments: readonly Comment[];
  readonly onSelectTarget: (target: CommentTarget) => void;
  readonly onFocusComment?: (commentId: string) => void;
}

export function CodebaseExplorer({
  pageSlug,
  layer: explicitLayer,
  comments,
  onSelectTarget,
  onFocusComment,
}: CodebaseExplorerProps) {
  const [data, setData] = useState<CodebaseExplorerReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [signaling, setSignaling] = useState(false);
  const [viewMode, setViewMode] = useState<"current" | "target">("current");
  const [activeLayerId, setActiveLayerId] = useState<string>("all");
  const [gapsOnly, setGapsOnly] = useState(false);
  const [openLayers, setOpenLayers] = useState<Record<string, boolean>>({});
  const [openDirs, setOpenDirs] = useState<Record<string, boolean>>({});
  const [openFiles, setOpenFiles] = useState<Record<string, boolean>>({});
  const [selected, setSelected] = useState<Selection | null>(null);

  const scopedLayer = useMemo(() => {
    if (explicitLayer) return explicitLayer;
    return data?.layers.find((l) => l.pageSlug === pageSlug)?.id;
  }, [explicitLayer, data, pageSlug]);

  useEffect(() => {
    setActiveLayerId(scopedLayer ?? "all");
    setViewMode("current");
    setGapsOnly(false);
    setOpenDirs({});
    setOpenFiles({});
    setSelected(scopedLayer ? { kind: "layer", layerId: scopedLayer } : null);
  }, [scopedLayer]);

  const targetFor = useCallback(
    (itemId: string, itemLabel: string): CommentTarget => ({
      kind: "section",
      id: `${pageSlug}#${itemId}`,
      label: `Codebase Explorer → ${itemLabel}`,
    }),
    [pageSlug],
  );

  const commentsFor = useCallback(
    (itemId: string) => {
      const targetId = `${pageSlug}#${itemId}`;
      return comments.filter(
        (c) =>
          c.status !== "resolved" &&
          c.target.kind === "section" &&
          c.target.id === targetId,
      );
    },
    [comments, pageSlug],
  );

  const openComment = useCallback(
    (itemId: string, itemLabel: string) => {
      onSelectTarget(targetFor(itemId, itemLabel));
    },
    [onSelectTarget, targetFor],
  );

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/codebase-explorer");
      const json = (await res.json()) as CodebaseExplorerReport;
      setData(json);
      const matchedLayerId =
        explicitLayer ?? json.layers.find((l) => l.pageSlug === pageSlug)?.id;
      setOpenLayers((prev) => {
        if (Object.keys(prev).length > 0) return prev;
        const init: Record<string, boolean> = {};
        for (const layer of json.layers) init[layer.id] = true;
        return init;
      });
      setOpenDirs((prev) => {
        if (Object.keys(prev).length > 0) return prev;
        const init: Record<string, boolean> = {};
        const targetLayer =
          json.layers.find((l) => l.id === matchedLayerId) ?? json.layers[0];
        if (targetLayer) {
          for (const child of targetLayer.children) {
            if (child.kind === "dir") init[child.relPath] = true;
          }
          for (const child of targetLayer.targetChildren) {
            if (child.kind === "dir") init[`target:${child.relPath}`] = true;
          }
        }
        return init;
      });
      setSelected((prev) => {
        if (prev) return prev;
        const target =
          json.layers.find((l) => l.id === matchedLayerId) ?? json.layers[0];
        return target ? { kind: "layer", layerId: target.id } : null;
      });
    } finally {
      setLoading(false);
    }
  }, [explicitLayer, pageSlug]);

  useEffect(() => {
    void load();
  }, [load]);

  const scopedLayers = useMemo(() => {
    if (!data) return [];
    if (scopedLayer) return data.layers.filter((l) => l.id === scopedLayer);
    return activeLayerId === "all"
      ? data.layers
      : data.layers.filter((l) => l.id === activeLayerId);
  }, [data, scopedLayer, activeLayerId]);

  const allGaps = useMemo(
    () => scopedLayers.flatMap((l) => l.gaps),
    [scopedLayers],
  );
  const hasAnyTarget = scopedLayers.some((l) => l.hasTarget);
  const isAligned = allGaps.length === 0;
  const effectiveViewMode: "current" | "target" =
    !hasAnyTarget || isAligned ? "current" : viewMode;

  const visibleLayers = useMemo(() => {
    if (!gapsOnly) return scopedLayers;
    if (effectiveViewMode === "target") {
      return scopedLayers
        .map((layer) => ({
          ...layer,
          targetChildren: filterTargetGapsOnly(layer.targetChildren),
        }))
        .filter((layer) => layer.targetChildren.length > 0);
    }
    return scopedLayers
      .map((layer) => ({
        ...layer,
        children: filterTreeGapsOnly(layer.children),
      }))
      .filter((layer) => layer.children.length > 0);
  }, [scopedLayers, gapsOnly, effectiveViewMode]);

  const activeDetail = useMemo(() => {
    if (!data || !selected) return null;
    const layer = data.layers.find((l) => l.id === selected.layerId);
    if (!layer) return null;
    if (selected.kind === "layer") {
      return { kind: "layer" as const, layer };
    }
    if (selected.kind === "target-node") {
      const node = findTargetNode(layer.targetChildren, selected.relPath);
      return node ? { kind: "target-node" as const, layer, node } : null;
    }
    if (selected.kind === "dir") {
      const dir = findDir(layer.children, selected.relPath);
      return dir ? { kind: "dir" as const, layer, dir } : null;
    }
    const file = findFile(layer.children, selected.relPath);
    if (!file) return null;
    if (selected.kind === "file") {
      return { kind: "file" as const, layer, file };
    }
    const sym = file.symbols.find((s) => s.name === selected.symbol);
    if (!sym) return { kind: "file" as const, layer, file };
    return { kind: "symbol" as const, layer, file, sym };
  }, [data, selected]);

  if (loading || !data) {
    return (
      <div className="border border-[var(--border-default)] bg-[var(--bg-subtle)] p-4 text-xs text-[var(--text-muted)]">
        Scanning codebase…
      </div>
    );
  }

  if (!data.configured) {
    return (
      <div
        className="border border-dashed border-[var(--border-default)] bg-[var(--bg-subtle)] p-4 text-xs space-y-2"
        data-atelier-component="codebase-explorer"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-semibold text-[var(--text-default)]">
            <Layers className="h-4 w-4 text-[var(--accent-text)]" />
            <span>Codebase Explorer not configured yet</span>
          </div>
          <button
            type="button"
            disabled={signaling}
            onClick={async () => {
              setSignaling(true);
              try {
                await emitSignal({
                  mode: "single",
                  signalTarget: "workspace",
                  items: [
                    {
                      action: "fetch-source",
                      phase: "model",
                      target: {
                        kind: "page",
                        id: pageSlug,
                        label: "Codebase Explorer",
                      },
                      message:
                        "Inspect the repository structure and create `codebase-layout.yaml` in the active Atelier workspace defining `root` and `layers[]` (`id`, `label`, `path`, `description`, optional `pageSlug`, `dirDescriptions`, and `target` layout spec) so the interactive Codebase Explorer lights up on module/component/layer pages.",
                    },
                  ],
                });
              } finally {
                setSignaling(false);
              }
            }}
            className="at-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold disabled:opacity-50"
          >
            <Sparkles className="h-3 w-3" />
            {signaling
              ? "Signaling…"
              : "Generate codebase-layout.yaml with Agent"}
          </button>
        </div>
        <p className="text-[var(--text-support)]">
          Add <code>.atelier/codebase-layout.yaml</code> (or per-initiative{" "}
          <code>codebase-layout.yaml</code>) with your repository{" "}
          <code>root</code> and <code>layers[]</code> to browse live files,
          exported symbols, and target-layout alignment gaps.
        </p>
      </div>
    );
  }

  const totalFiles = scopedLayers.reduce(
    (n, l) => n + countStats(l.children).files,
    0,
  );
  const missingCount = allGaps.filter((g) => g.kind === "missing").length;
  const extraCount = allGaps.filter((g) => g.kind === "extra").length;

  const renderCommentBadge = (itemId: string, small = false) => {
    const itemComments = commentsFor(itemId);
    if (itemComments.length === 0) return null;
    return (
      <button
        type="button"
        aria-label={`View ${itemComments.length} comment(s)`}
        onClick={(e) => {
          e.stopPropagation();
          const first = itemComments[0];
          if (first && onFocusComment) onFocusComment(first.id);
        }}
        className={`inline-flex items-center gap-0.5 border border-[var(--accent-bg)] bg-[var(--accent-subtle)] px-1 text-[var(--accent-text)] ${
          small ? "text-[9px]" : "text-[10px]"
        }`}
      >
        <MessageSquare className="h-2.5 w-2.5" />
        {itemComments.length}
      </button>
    );
  };

  const renderCurrentTreeNodes = (
    layerId: string,
    nodes: readonly CodebaseTreeNode[],
  ) =>
    nodes.map((node) => {
      if (node.kind === "dir") {
        const dirOpen = Boolean(openDirs[node.relPath]);
        const dirSelected =
          selected?.kind === "dir" && selected.relPath === node.relPath;
        const { gapFiles } = countStats(node.children);
        return (
          <div key={node.relPath} className="mt-0.5">
            <div
              className={`flex items-center gap-1 px-1.5 py-1 ${
                dirSelected
                  ? "bg-[var(--accent-subtle)] text-[var(--accent-text)]"
                  : "text-[var(--text-default)] hover:bg-[var(--bg-hover)]"
              }`}
            >
              <button
                type="button"
                aria-label={`Toggle ${node.name}`}
                onClick={() =>
                  setOpenDirs((prev) => ({
                    ...prev,
                    [node.relPath]: !prev[node.relPath],
                  }))
                }
                className="p-0.5 text-[var(--text-muted)]"
              >
                {dirOpen ? (
                  <ChevronDown className="h-3 w-3" />
                ) : (
                  <ChevronRight className="h-3 w-3" />
                )}
              </button>
              <button
                type="button"
                title="Double-click to add a comment"
                onClick={() =>
                  setSelected({ kind: "dir", layerId, relPath: node.relPath })
                }
                onDoubleClick={() =>
                  openComment(node.relPath, `${node.relPath}/`)
                }
                className="flex flex-1 items-center gap-1.5 text-left font-mono font-medium"
              >
                {dirOpen ? (
                  <FolderOpen className="h-3.5 w-3.5 shrink-0 text-[var(--accent-text)]" />
                ) : (
                  <Folder className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                )}
                <span className="truncate">{node.name}/</span>
                <span className="ml-auto flex items-center gap-1">
                  {gapFiles > 0 && (
                    <span className="border border-[var(--warn-border)] bg-[var(--warn-subtle)] px-1 text-[10px] font-medium text-[var(--warn-text)]">
                      {gapFiles} extra
                    </span>
                  )}
                </span>
              </button>
              {renderCommentBadge(node.relPath)}
            </div>
            {dirOpen && (
              <div className="ml-3 border-l border-[var(--border-subtle)] pl-1.5">
                {renderCurrentTreeNodes(layerId, node.children)}
              </div>
            )}
          </div>
        );
      }

      const fileOpen = Boolean(openFiles[node.relPath]);
      const fileSelected =
        selected?.kind === "file" && selected.relPath === node.relPath;
      return (
        <div key={node.relPath} className="mt-0.5">
          <div
            className={`flex items-center gap-1 px-1.5 py-1 ${
              fileSelected
                ? "bg-[var(--accent-subtle)] text-[var(--accent-text)]"
                : "text-[var(--text-support)] hover:bg-[var(--bg-hover)]"
            }`}
          >
            <button
              type="button"
              aria-label={`Toggle ${node.name}`}
              onClick={() =>
                setOpenFiles((prev) => ({
                  ...prev,
                  [node.relPath]: !prev[node.relPath],
                }))
              }
              className="p-0.5 text-[var(--text-muted)]"
            >
              {fileOpen ? (
                <ChevronDown className="h-3 w-3" />
              ) : (
                <ChevronRight className="h-3 w-3" />
              )}
            </button>
            <button
              type="button"
              title="Double-click to add a comment"
              onClick={() =>
                setSelected({ kind: "file", layerId, relPath: node.relPath })
              }
              onDoubleClick={() => openComment(node.relPath, node.relPath)}
              className="flex flex-1 items-center gap-1.5 text-left font-mono"
            >
              <FileCode2 className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
              <span className="truncate">{node.name}</span>
              <span className="ml-auto flex items-center gap-1">
                {node.gaps.length > 0 && (
                  <span
                    title="Extra file not in target layout"
                    className="border border-[var(--warn-border)] bg-[var(--warn-subtle)] px-1 text-[9px] text-[var(--warn-text)]"
                  >
                    extra
                  </span>
                )}
              </span>
            </button>
            {renderCommentBadge(node.relPath)}
          </div>
          {fileOpen && (
            <div className="ml-4 border-l border-[var(--border-subtle)] pl-1.5">
              {node.symbols.map((sym) => {
                const symSelected =
                  selected?.kind === "symbol" &&
                  selected.relPath === node.relPath &&
                  selected.symbol === sym.name;
                return (
                  <div
                    key={`${node.relPath}:${sym.name}`}
                    className={`mt-0.5 flex items-center gap-1 px-1.5 py-0.5 font-mono text-[11px] ${
                      symSelected
                        ? "bg-[var(--accent-subtle)] text-[var(--accent-text)]"
                        : "text-[var(--text-support)] hover:bg-[var(--bg-hover)]"
                    }`}
                  >
                    <button
                      type="button"
                      title="Double-click to add a comment"
                      onClick={() =>
                        setSelected({
                          kind: "symbol",
                          layerId,
                          relPath: node.relPath,
                          symbol: sym.name,
                        })
                      }
                      onDoubleClick={() =>
                        openComment(
                          `${node.relPath}:${sym.name}`,
                          `${node.name} → ${sym.name}`,
                        )
                      }
                      className="flex flex-1 items-center gap-1.5 text-left"
                    >
                      <span className="inline-block w-5 shrink-0 border border-[var(--border-default)] bg-[var(--bg-subtle)] text-center text-[9px] text-[var(--text-muted)]">
                        {KIND_BADGE[sym.kind]}
                      </span>
                      <span className="truncate">{sym.name}</span>
                    </button>
                    {renderCommentBadge(`${node.relPath}:${sym.name}`, true)}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      );
    });

  const renderTargetTreeNodes = (
    layerId: string,
    nodes: readonly CodebaseTargetTreeNode[],
  ) =>
    nodes.map((node) => {
      const key = `target:${node.relPath}`;
      const isDir = node.kind === "dir";
      const hasChildren = Boolean(node.children && node.children.length > 0);
      const dirOpen = Boolean(openDirs[key]);
      const isSelected =
        selected?.kind === "target-node" && selected.relPath === node.relPath;

      return (
        <div key={key} className="mt-0.5">
          <div
            className={`flex items-center gap-1 px-1.5 py-1 ${
              isSelected
                ? "bg-[var(--accent-subtle)] text-[var(--accent-text)]"
                : "text-[var(--text-default)] hover:bg-[var(--bg-hover)]"
            }`}
          >
            {isDir && hasChildren ? (
              <button
                type="button"
                aria-label={`Toggle ${node.name}`}
                onClick={() =>
                  setOpenDirs((prev) => ({ ...prev, [key]: !prev[key] }))
                }
                className="p-0.5 text-[var(--text-muted)]"
              >
                {dirOpen ? (
                  <ChevronDown className="h-3 w-3" />
                ) : (
                  <ChevronRight className="h-3 w-3" />
                )}
              </button>
            ) : (
              <span className="inline-block w-4 shrink-0" />
            )}
            <button
              type="button"
              title="Double-click to add a comment"
              onClick={() =>
                setSelected({
                  kind: "target-node",
                  layerId,
                  relPath: node.relPath,
                })
              }
              onDoubleClick={() => openComment(node.relPath, node.relPath)}
              className="flex flex-1 items-center gap-1.5 text-left font-mono"
            >
              {isDir ? (
                dirOpen ? (
                  <FolderOpen className="h-3.5 w-3.5 shrink-0 text-[var(--accent-text)]" />
                ) : (
                  <Folder className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                )
              ) : (
                <FileCode2 className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
              )}
              <span className="truncate">
                {isDir ? `${node.name}/` : node.name}
              </span>
              <span className="ml-auto flex items-center gap-1">
                {node.status === "missing" ? (
                  <span className="border border-[var(--warn-border)] bg-[var(--warn-subtle)] px-1 text-[9px] text-[var(--warn-text)]">
                    missing
                  </span>
                ) : (
                  <span className="border border-emerald-500/40 bg-emerald-500/10 px-1 text-[9px] text-emerald-700 dark:text-emerald-300">
                    ok
                  </span>
                )}
              </span>
            </button>
            {renderCommentBadge(node.relPath)}
          </div>
          {isDir && hasChildren && dirOpen && node.children && (
            <div className="ml-3 border-l border-[var(--border-subtle)] pl-1.5">
              {renderTargetTreeNodes(layerId, node.children)}
            </div>
          )}
        </div>
      );
    });

  return (
    <div className="space-y-2.5" data-atelier-component="codebase-explorer">
      {/* Multi-layer filter pills when rendering unscoped across multiple layers */}
      {!scopedLayer && data.layers.length > 1 && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <button
            type="button"
            onClick={() => setActiveLayerId("all")}
            className={`border px-2 py-0.5 text-[11px] font-medium ${
              activeLayerId === "all"
                ? "border-[var(--accent-bg)] bg-[var(--accent-subtle)] text-[var(--accent-text)]"
                : "border-[var(--border-default)] bg-[var(--bg-subtle)] text-[var(--text-support)] hover:bg-[var(--bg-hover)]"
            }`}
          >
            All layers ({data.layers.length})
          </button>
          {data.layers.map((layer) => (
            <button
              key={layer.id}
              type="button"
              onClick={() => {
                setActiveLayerId(layer.id);
                setSelected({ kind: "layer", layerId: layer.id });
              }}
              className={`border px-2 py-0.5 text-[11px] font-medium ${
                activeLayerId === layer.id
                  ? "border-[var(--accent-bg)] bg-[var(--accent-subtle)] text-[var(--accent-text)]"
                  : "border-[var(--border-default)] bg-[var(--bg-subtle)] text-[var(--text-support)] hover:bg-[var(--bg-hover)]"
              }`}
            >
              {layer.label}
            </button>
          ))}
        </div>
      )}

      {/* Status banner */}
      {isAligned ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-200">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <span className="font-semibold">
              {hasAnyTarget
                ? "Aligned with target layout"
                : "Live codebase scan"}
            </span>
            <span className="font-mono opacity-80">
              (
              {scopedLayers.length === 1 ? scopedLayers[0]?.relPath : data.root}
              / · {totalFiles} files
              {hasAnyTarget ? " · 0 gaps" : ""})
            </span>
          </div>
          <button
            type="button"
            onClick={() => void load()}
            className="at-btn-secondary inline-flex items-center gap-1 px-2 py-1 text-[11px]"
          >
            <RefreshCw className="h-3 w-3" />
            Rescan
          </button>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 border border-[var(--border-default)] bg-[var(--bg-subtle)] px-3 py-2 text-xs">
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="inline-flex border border-[var(--border-default)] bg-[var(--bg-surface)]">
                <button
                  type="button"
                  onClick={() => {
                    setViewMode("current");
                    const l = scopedLayers[0];
                    if (l) setSelected({ kind: "layer", layerId: l.id });
                  }}
                  className={`px-2.5 py-1 text-[11px] font-medium ${
                    effectiveViewMode === "current"
                      ? "bg-[var(--accent-subtle)] font-semibold text-[var(--accent-text)]"
                      : "text-[var(--text-support)] hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  Current ({totalFiles} files)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setViewMode("target");
                    const l = scopedLayers[0];
                    if (l) setSelected({ kind: "layer", layerId: l.id });
                  }}
                  className={`border-l border-[var(--border-default)] px-2.5 py-1 text-[11px] font-medium ${
                    effectiveViewMode === "target"
                      ? "bg-[var(--accent-subtle)] font-semibold text-[var(--accent-text)]"
                      : "text-[var(--text-support)] hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  Target (
                  {scopedLayers.reduce(
                    (n, l) => n + countTargetStats(l.targetChildren).total,
                    0,
                  )}{" "}
                  entries)
                </button>
              </div>
              <span className="inline-flex items-center gap-1 text-[var(--warn-text)]">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <strong>
                  {allGaps.length} layout gap{allGaps.length === 1 ? "" : "s"}
                </strong>
                <span className="text-[var(--text-muted)]">
                  ({missingCount} missing, {extraCount} extra)
                </span>
              </span>
            </div>
            <div className="flex items-center gap-2">
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-[var(--text-support)]">
                <input
                  type="checkbox"
                  checked={gapsOnly}
                  onChange={(e) => setGapsOnly(e.target.checked)}
                  className="h-3.5 w-3.5 cursor-pointer accent-[var(--accent-bg)]"
                />
                <span>Gaps only</span>
              </label>
              <button
                type="button"
                onClick={() => void load()}
                className="at-btn-secondary inline-flex items-center gap-1 px-2 py-1 text-[11px]"
              >
                <RefreshCw className="h-3 w-3" />
                Rescan
              </button>
            </div>
          </div>

          <details className="border border-[var(--warn-border)] bg-[var(--warn-subtle)] px-3 py-2 text-xs text-[var(--warn-text)]">
            <summary className="cursor-pointer font-semibold select-none">
              Layout gaps vs. target ({allGaps.length}: {missingCount} missing,{" "}
              {extraCount} extra)
            </summary>
            <ul className="mt-2 max-h-48 space-y-1 overflow-y-auto pl-1 font-mono text-[11px]">
              {allGaps.map((g) => (
                <li
                  key={`${g.kind}:${g.relPath}`}
                  className="flex items-baseline gap-2"
                >
                  <span className="shrink-0 border border-[var(--warn-border)] px-1 text-[9px] uppercase">
                    {g.kind}
                  </span>
                  <span className="font-semibold">{g.relPath}</span>
                  <span className="font-sans text-[11px] opacity-80">
                    — {g.message}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        </>
      )}

      {/* Two-pane explorer */}
      <div className="grid grid-cols-1 border border-[var(--border-default)] bg-[var(--bg-surface)] md:grid-cols-12">
        <div className="max-h-[620px] overflow-y-auto border-b border-[var(--border-default)] p-2 text-xs md:col-span-5 md:border-r md:border-b-0">
          {visibleLayers.map((layer) => {
            const layerOpen = Boolean(openLayers[layer.id]);
            const layerSelected =
              selected?.kind === "layer" && selected.layerId === layer.id;

            return (
              <div key={layer.id} className="mb-1.5">
                <div
                  className={`flex items-center gap-1 px-1.5 py-1 ${
                    layerSelected
                      ? "bg-[var(--accent-subtle)] text-[var(--accent-text)]"
                      : "text-[var(--text-default)] hover:bg-[var(--bg-hover)]"
                  }`}
                >
                  <button
                    type="button"
                    aria-label={`Toggle ${layer.name}`}
                    onClick={() =>
                      setOpenLayers((prev) => ({
                        ...prev,
                        [layer.id]: !prev[layer.id],
                      }))
                    }
                    className="p-0.5 text-[var(--text-muted)]"
                  >
                    {layerOpen ? (
                      <ChevronDown className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    title="Double-click to add a comment"
                    onClick={() =>
                      setSelected({ kind: "layer", layerId: layer.id })
                    }
                    onDoubleClick={() =>
                      openComment(layer.relPath, `${layer.name}/`)
                    }
                    className="flex flex-1 items-center gap-1.5 text-left font-mono font-semibold"
                  >
                    <Layers className="h-3.5 w-3.5 shrink-0 text-[var(--accent-text)]" />
                    <span className="truncate">{layer.name}/</span>
                    <span className="ml-auto flex items-center gap-1">
                      {layer.hasTarget &&
                        (layer.aligned ? (
                          <span className="border border-emerald-500/40 bg-emerald-500/10 px-1 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                            aligned
                          </span>
                        ) : (
                          <span className="border border-[var(--warn-border)] bg-[var(--warn-subtle)] px-1 text-[10px] font-medium text-[var(--warn-text)]">
                            {layer.gaps.length} gap
                            {layer.gaps.length === 1 ? "" : "s"}
                          </span>
                        ))}
                    </span>
                  </button>
                  {renderCommentBadge(layer.relPath)}
                </div>

                {layerOpen && (
                  <div className="ml-3 border-l border-[var(--border-subtle)] pl-1.5">
                    {effectiveViewMode === "target"
                      ? renderTargetTreeNodes(layer.id, layer.targetChildren)
                      : renderCurrentTreeNodes(layer.id, layer.children)}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Detail view */}
        <div className="max-h-[620px] overflow-y-auto p-4 text-xs md:col-span-7">
          {!activeDetail ? (
            <div className="text-[var(--text-muted)]">
              Select a layer, directory, file, or exported symbol on the left to
              inspect it.
            </div>
          ) : activeDetail.kind === "layer" ? (
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
                    Module / Layer ({effectiveViewMode})
                  </div>
                  <h4 className="mt-0.5 font-mono text-sm font-bold text-[var(--text-default)]">
                    {activeDetail.layer.relPath}/
                  </h4>
                  <p className="mt-1 text-[var(--text-support)]">
                    {activeDetail.layer.description}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    openComment(
                      activeDetail.layer.relPath,
                      `${activeDetail.layer.name}/`,
                    )
                  }
                  className="at-btn-secondary inline-flex shrink-0 items-center gap-1 px-2 py-1 text-[11px]"
                >
                  <MessageSquarePlus className="h-3 w-3" />
                  Comment
                </button>
              </div>
              <div className="space-y-1.5">
                {effectiveViewMode === "target" ? (
                  <>
                    <div className="text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
                      Target entries ({activeDetail.layer.targetChildren.length}
                      )
                    </div>
                    {activeDetail.layer.targetChildren.map((entry) => (
                      <button
                        key={entry.relPath}
                        type="button"
                        onClick={() => {
                          if (entry.kind === "dir") {
                            setOpenDirs((prev) => ({
                              ...prev,
                              [`target:${entry.relPath}`]: true,
                            }));
                          }
                          setSelected({
                            kind: "target-node",
                            layerId: activeDetail.layer.id,
                            relPath: entry.relPath,
                          });
                        }}
                        className="flex w-full items-center justify-between border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-left hover:bg-[var(--bg-hover)]"
                      >
                        <span className="font-mono font-semibold text-[var(--text-default)]">
                          {entry.kind === "dir" ? `${entry.name}/` : entry.name}
                        </span>
                        <span
                          className={`text-[10px] font-medium ${
                            entry.status === "missing"
                              ? "text-[var(--warn-text)]"
                              : "text-emerald-700 dark:text-emerald-300"
                          }`}
                        >
                          {entry.status === "missing" ? "missing" : "matched"}
                        </span>
                      </button>
                    ))}
                  </>
                ) : (
                  <>
                    <div className="text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
                      Top-level entries ({activeDetail.layer.children.length})
                    </div>
                    {activeDetail.layer.children.map((entry) => {
                      const stats =
                        entry.kind === "dir"
                          ? countStats(entry.children)
                          : {
                              files: 1,
                              gapFiles: entry.gaps.length > 0 ? 1 : 0,
                            };
                      return (
                        <button
                          key={entry.relPath}
                          type="button"
                          onClick={() => {
                            if (entry.kind === "dir") {
                              setOpenDirs((prev) => ({
                                ...prev,
                                [entry.relPath]: true,
                              }));
                              setSelected({
                                kind: "dir",
                                layerId: activeDetail.layer.id,
                                relPath: entry.relPath,
                              });
                            } else {
                              setOpenFiles((prev) => ({
                                ...prev,
                                [entry.relPath]: true,
                              }));
                              setSelected({
                                kind: "file",
                                layerId: activeDetail.layer.id,
                                relPath: entry.relPath,
                              });
                            }
                          }}
                          className="flex w-full items-center justify-between border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-left hover:bg-[var(--bg-hover)]"
                        >
                          <span className="font-mono font-semibold text-[var(--text-default)]">
                            {entry.kind === "dir"
                              ? `${entry.name}/`
                              : entry.name}
                          </span>
                          <span className="text-[11px] text-[var(--text-muted)]">
                            {entry.kind === "dir"
                              ? `${stats.files} file${stats.files === 1 ? "" : "s"}`
                              : `${entry.symbols.length} exports · ${entry.lineCount} lines`}
                          </span>
                        </button>
                      );
                    })}
                  </>
                )}
              </div>
            </div>
          ) : activeDetail.kind === "target-node" ? (
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
                    Target {activeDetail.node.kind}
                  </div>
                  <h4 className="mt-0.5 font-mono text-sm font-bold text-[var(--text-default)]">
                    {activeDetail.node.relPath}
                    {activeDetail.node.kind === "dir" ? "/" : ""}
                  </h4>
                  <p className="mt-1 text-[var(--text-support)]">
                    {activeDetail.node.purpose}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    openComment(
                      activeDetail.node.relPath,
                      activeDetail.node.relPath,
                    )
                  }
                  className="at-btn-secondary inline-flex shrink-0 items-center gap-1 px-2 py-1 text-[11px]"
                >
                  <MessageSquarePlus className="h-3 w-3" />
                  Comment
                </button>
              </div>
              {activeDetail.node.status === "missing" ? (
                <div className="border border-[var(--warn-border)] bg-[var(--warn-subtle)] p-3 text-xs text-[var(--warn-text)]">
                  Missing on disk — not yet created or renamed to target path.
                </div>
              ) : (
                <div className="border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-800 dark:text-emerald-200">
                  Present on disk and aligned with target layout.
                </div>
              )}
            </div>
          ) : activeDetail.kind === "dir" ? (
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
                    {activeDetail.layer.label} Directory
                  </div>
                  <h4 className="mt-0.5 font-mono text-sm font-bold text-[var(--text-default)]">
                    {activeDetail.dir.relPath}/
                  </h4>
                  {activeDetail.dir.description && (
                    <p className="mt-1 text-[var(--text-support)]">
                      {activeDetail.dir.description}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() =>
                    openComment(
                      activeDetail.dir.relPath,
                      `${activeDetail.dir.relPath}/`,
                    )
                  }
                  className="at-btn-secondary inline-flex shrink-0 items-center gap-1 px-2 py-1 text-[11px]"
                >
                  <MessageSquarePlus className="h-3 w-3" />
                  Comment
                </button>
              </div>
              <div className="space-y-1.5">
                {(() => {
                  const files = collectFiles(activeDetail.dir.children);
                  return (
                    <>
                      <div className="text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
                        Files ({files.length})
                      </div>
                      {files.map((f) => (
                        <button
                          key={f.relPath}
                          type="button"
                          onClick={() => {
                            setOpenFiles((prev) => ({
                              ...prev,
                              [f.relPath]: true,
                            }));
                            setSelected({
                              kind: "file",
                              layerId: activeDetail.layer.id,
                              relPath: f.relPath,
                            });
                          }}
                          className="flex w-full items-center justify-between border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-left hover:bg-[var(--bg-hover)]"
                        >
                          <span className="font-mono font-semibold text-[var(--text-default)]">
                            {f.relPath.slice(
                              activeDetail.dir.relPath.length + 1,
                            )}
                          </span>
                          <span className="text-[11px] text-[var(--text-muted)]">
                            {f.symbols.length} exports · {f.lineCount} lines
                            {f.gaps.length > 0 && (
                              <span className="ml-2 text-[var(--warn-text)]">
                                · extra
                              </span>
                            )}
                          </span>
                        </button>
                      ))}
                    </>
                  );
                })()}
              </div>
            </div>
          ) : activeDetail.kind === "file" ? (
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
                    {activeDetail.layer.label} file
                  </div>
                  <h4 className="mt-0.5 font-mono text-sm font-bold text-[var(--text-default)]">
                    {activeDetail.file.relPath}
                  </h4>
                  <div className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                    {activeDetail.file.lineCount} lines ·{" "}
                    {activeDetail.file.symbols.length} exported symbols
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    openComment(
                      activeDetail.file.relPath,
                      activeDetail.file.relPath,
                    )
                  }
                  className="at-btn-secondary inline-flex shrink-0 items-center gap-1 px-2 py-1 text-[11px]"
                >
                  <MessageSquarePlus className="h-3 w-3" />
                  Comment
                </button>
              </div>

              {activeDetail.file.gaps.length > 0 && (
                <div className="space-y-1 border border-[var(--warn-border)] bg-[var(--warn-subtle)] p-3 text-[var(--warn-text)]">
                  <div className="text-[10px] font-bold tracking-wider uppercase">
                    Layout gap
                  </div>
                  <ul className="list-disc space-y-1 pl-4 text-xs">
                    {activeDetail.file.gaps.map((g) => (
                      <li key={g}>{g}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="space-y-1.5">
                <div className="text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
                  Exported symbols
                </div>
                {activeDetail.file.symbols.map((sym) => (
                  <button
                    key={sym.name}
                    type="button"
                    onClick={() =>
                      setSelected({
                        kind: "symbol",
                        layerId: activeDetail.layer.id,
                        relPath: activeDetail.file.relPath,
                        symbol: sym.name,
                      })
                    }
                    className="flex w-full items-center justify-between border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-left hover:bg-[var(--bg-hover)]"
                  >
                    <div className="flex items-center gap-2 font-mono">
                      <span className="border border-[var(--border-default)] bg-[var(--bg-surface)] px-1 text-[9px] text-[var(--text-muted)]">
                        {sym.kind}
                      </span>
                      <span className="font-semibold text-[var(--text-default)]">
                        {sym.name}
                      </span>
                    </div>
                    <span className="text-[11px] text-[var(--text-muted)]">
                      L{sym.line}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
                    {activeDetail.sym.kind}
                  </div>
                  <h4 className="mt-0.5 font-mono text-sm font-bold text-[var(--text-default)]">
                    {activeDetail.sym.name}
                  </h4>
                  <div className="mt-0.5 font-mono text-[11px] text-[var(--text-muted)]">
                    {activeDetail.file.relPath}:{activeDetail.sym.line}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    openComment(
                      `${activeDetail.file.relPath}:${activeDetail.sym.name}`,
                      `${activeDetail.file.name} → ${activeDetail.sym.name}`,
                    )
                  }
                  className="at-btn-secondary inline-flex shrink-0 items-center gap-1 px-2 py-1 text-[11px]"
                >
                  <MessageSquarePlus className="h-3 w-3" />
                  Comment
                </button>
              </div>
              <div>
                <div className="mb-1 text-[10px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
                  Current definition on disk
                </div>
                <MarkdownViewer
                  content={`\`\`\`${fenceLanguageForFile(activeDetail.file.relPath)}\n${activeDetail.sym.snippet}\n\`\`\``}
                />
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
