import {
  ChevronDown,
  ChevronRight,
  Compass,
  Flame,
  GitBranch,
  HelpCircle,
  Maximize2,
  Minimize2,
} from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import {
  AgentChoice,
  type BlockRenderProps,
  emitSignal,
  HoverTip,
  mayDo,
  RevisionConflict,
  savePage,
  useDraft,
} from "../../../../../client.ts";
import { openQuestionsOn } from "../../../model/chains/index.ts";
import type { Question } from "../../../model/decisions/index.ts";

export type GrillTopicStatus = "open" | "frontier" | "settled" | "parked";

export interface GrillTopicNode {
  readonly id: string;
  readonly label: string;
  readonly note?: string;
  readonly status: GrillTopicStatus;
  readonly lineIndex?: number;
  readonly path: readonly string[];
  readonly children: GrillTopicNode[];
}

export function updateTopicStatusInMarkdown(
  markdown: string,
  lineIndex: number,
  nextStatus: GrillTopicStatus,
): string {
  const lines = markdown.split(/\r?\n/);
  const target = lines[lineIndex];
  if (target === undefined) return markdown;
  const listMatch = target.match(/^(\s*[-*+]\s+)(.*)$/);
  if (!listMatch) return markdown;
  const prefix = listMatch[1] ?? "";
  let rest = listMatch[2] ?? "";
  rest = rest.replace(/^(\[[xX ]\]\s+)/, "");
  rest = rest.replace(/^\[(open|frontier|settled|parked)\]\s*/i, "");
  lines[lineIndex] = `${prefix}[${nextStatus}] ${rest}`;
  return lines.join("\n");
}

function parseTopicLine(raw: string): {
  label: string;
  note?: string;
  status: GrillTopicStatus;
} {
  let text = raw.trim();
  let status: GrillTopicStatus = "open";

  const checkboxMatch = text.match(/^\[([xX ])\]\s+(.*)$/);
  if (checkboxMatch) {
    if (checkboxMatch[1]?.toLowerCase() === "x") status = "settled";
    text = (checkboxMatch[2] ?? "").trim();
  }

  const tagMatch = text.match(/^\[(open|frontier|settled|parked)\]\s*(.*)$/i);
  if (tagMatch) {
    const parsedTag = (tagMatch[1] ?? "").toLowerCase();
    if (
      parsedTag === "open" ||
      parsedTag === "frontier" ||
      parsedTag === "settled" ||
      parsedTag === "parked"
    ) {
      status = parsedTag;
    }
    text = (tagMatch[2] ?? "").trim();
  }

  const splitMatch = text.match(/^(.+?)(?:\s+(?:—|--)\s+|:\s+)(.+)$/);
  let label = text;
  let note: string | undefined;
  if (splitMatch) {
    label = (splitMatch[1] ?? "").trim();
    note = (splitMatch[2] ?? "").trim();
  }

  label = label
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/`(.+?)`/g, "$1")
    .trim();
  if (note) {
    note = note
      .replace(/\*\*(.+?)\*\*/g, "$1")
      .replace(/`(.+?)`/g, "$1")
      .trim();
  }
  return note ? { label, note, status } : { label, status };
}

export function parseGrillingTree(markdown: string): GrillTopicNode[] {
  const roots: GrillTopicNode[] = [];
  const stack: Array<{ indent: number; node: GrillTopicNode }> = [];
  let currentHeadingNode: GrillTopicNode | null = null;
  let seq = 0;

  const lines = markdown.split(/\r?\n/);
  for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    const rawLine = lines[lineIndex] ?? "";
    const headingMatch = rawLine.match(/^##\s+(.+?)\s*$/);
    if (headingMatch) {
      const title = (headingMatch[1] ?? "").trim();
      if (!title) continue;
      stack.length = 0;
      const node: GrillTopicNode = {
        id: `topic-${++seq}`,
        label: title,
        status: "open",
        path: [title],
        children: [],
      };
      currentHeadingNode = node;
      roots.push(node);
      continue;
    }

    const listMatch = rawLine.match(/^(\s*)[-*+]\s+(.+?)\s*$/);
    if (!listMatch) continue;

    const indent = (listMatch[1] ?? "").replace(/\t/g, "  ").length;
    const parsed = parseTopicLine(listMatch[2] ?? "");
    if (!parsed.label) continue;

    while (
      stack.length > 0 &&
      (stack[stack.length - 1]?.indent ?? -1) >= indent
    ) {
      stack.pop();
    }

    const parent = stack[stack.length - 1]?.node ?? currentHeadingNode;
    const path = parent ? [...parent.path, parsed.label] : [parsed.label];
    const node: GrillTopicNode = {
      id: `topic-${++seq}`,
      label: parsed.label,
      ...(parsed.note ? { note: parsed.note } : {}),
      status: parsed.status,
      lineIndex,
      path,
      children: [],
    };

    if (parent) {
      parent.children.push(node);
    } else {
      roots.push(node);
    }
    stack.push({ indent, node });
  }

  return roots;
}

function countDescendants(node: GrillTopicNode): number {
  let count = 0;
  for (const child of node.children) {
    count += 1 + countDescendants(child);
  }
  return count;
}

function collectBranchIds(nodes: readonly GrillTopicNode[]): string[] {
  const ids: string[] = [];
  const walk = (list: readonly GrillTopicNode[]) => {
    for (const n of list) {
      if (n.children.length > 0) {
        ids.push(n.id);
        walk(n.children);
      }
    }
  };
  walk(nodes);
  return ids;
}

function flattenNodes(nodes: readonly GrillTopicNode[]): GrillTopicNode[] {
  const out: GrillTopicNode[] = [];
  const walk = (list: readonly GrillTopicNode[]) => {
    for (const n of list) {
      out.push(n);
      walk(n.children);
    }
  };
  walk(nodes);
  return out;
}

const STATUS_STYLE: Record<
  GrillTopicStatus,
  {
    readonly label: string;
    readonly description: string;
    readonly bg: string;
    readonly border: string;
    readonly text: string;
  }
> = {
  frontier: {
    label: "frontier",
    description:
      "Frontier: you can decide this now, because everything before it is settled.",
    bg: "var(--accent-subtle)",
    border: "var(--accent-bg)",
    text: "var(--accent-text)",
  },
  open: {
    label: "open",
    description: "Open: something else has to be decided or found out first.",
    bg: "var(--warn-subtle)",
    border: "var(--warn-border)",
    text: "var(--warn-text)",
  },
  settled: {
    label: "settled",
    description:
      "Settled: decided. It only comes back if something that it depends on changes.",
    bg: "var(--positive-subtle)",
    border: "var(--positive-border)",
    text: "var(--positive-text)",
  },
  parked: {
    label: "parked",
    description: "Parked: left for later on purpose.",
    bg: "var(--bg-subtle)",
    border: "var(--border-default)",
    text: "var(--text-muted)",
  },
};

const ALL_TOPIC_STATUSES: readonly GrillTopicStatus[] = [
  "frontier",
  "open",
  "settled",
  "parked",
];

function matchQuestionsToBranch(
  node: GrillTopicNode,
  questions: readonly Question[],
): readonly Question[] {
  const keywords = node.label
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 4);
  if (keywords.length === 0) return [];
  return questions.filter((q) => {
    const hay = `${q.id} ${q.title} ${q.prompt}`.toLowerCase();
    return keywords.some((kw) => hay.includes(kw));
  });
}

export function HyperagenticGrillingTreeBlock({
  page,
  snapshot,
  onReload,
  renderQuestions,
}: BlockRenderProps & {
  readonly renderQuestions?: (questions: readonly Question[]) => ReactNode;
}) {
  const canWrite = mayDo("write");
  const canSend = mayDo("send-work");
  const tree = useMemo(() => parseGrillingTree(page.body), [page.body]);
  const allFlat = useMemo(() => flattenNodes(tree), [tree]);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(
    () =>
      allFlat.find((n) => n.status === "frontier")?.id ??
      allFlat[0]?.id ??
      null,
  );
  const [statusMenuNodeId, setStatusMenuNodeId] = useState<string | null>(null);
  const [direction, setDirection] = useDraft(`grill:${page.slug}`, "");
  const [busy, setBusy] = useState(false);
  const [agent, setAgent] = useState("");

  const selectedNode = useMemo(
    () => allFlat.find((n) => n.id === selectedNodeId) ?? allFlat[0] ?? null,
    [allFlat, selectedNodeId],
  );

  const openQuestions = useMemo(
    () => openQuestionsOn(page, snapshot),
    [page, snapshot],
  );
  const inNoBranch = useMemo(() => {
    const matched = new Set(
      allFlat.flatMap((node) => matchQuestionsToBranch(node, openQuestions)),
    );
    return openQuestions.filter((q) => !matched.has(q));
  }, [allFlat, openQuestions]);

  const branchQuestions = useMemo(() => {
    if (!selectedNode) return [];
    return matchQuestionsToBranch(selectedNode, openQuestions);
  }, [selectedNode, openQuestions]);

  const toggleCollapse = (id: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const expandAll = () => setCollapsed(new Set());
  const collapseAll = () => setCollapsed(new Set(collectBranchIds(tree)));

  const handleUpdateBody = async (nextBody: string) => {
    setBusy(true);
    try {
      await savePage({
        slug: page.slug,
        phase: page.phase,
        pageType: page.pageType,
        order: page.order,
        ...(page.parentSlug !== undefined
          ? { parentSlug: page.parentSlug }
          : {}),
        ...(page.dependsOn ? { dependsOn: page.dependsOn } : {}),
        title: page.title,
        summary: page.summary,
        ...(page.guidance !== undefined ? { guidance: page.guidance } : {}),
        body: nextBody,
        ...(page.revision ? { ifRevision: page.revision } : {}),
      });
      onReload();
    } catch (err) {
      if (!(err instanceof RevisionConflict)) throw err;
      // The tree on screen is no longer current. Show the current one so the change can be made again.
      onReload();
    } finally {
      setBusy(false);
    }
  };

  const handleGrillBranch = async (input: {
    readonly node: GrillTopicNode;
    readonly direction?: string;
  }) => {
    setBusy(true);
    try {
      const pathStr = input.node.path.join(" -> ");
      const msg = input.direction
        ? `Grill and expand the "${input.node.label}" branch (${pathStr}) on page "${page.slug}" with direction: ${input.direction}. Record what is open as questions, and update the tree.`
        : `Grill and expand the "${input.node.label}" branch (${pathStr}) on page "${page.slug}". Record what is open as questions, and add branches for them.`;
      await emitSignal({
        signalTarget: "workspace",
        tasks: [
          {
            action: "grill",
            phase: page.phase,
            target: {
              kind: "page",
              id: page.slug,
              label: `${page.title} -> ${input.node.label}`,
            },
            message: msg,
            ...(agent ? { chosenAgent: agent } : {}),
            metadata: {
              pageSlug: page.slug,
              branchPath: input.node.path,
              branchLabel: input.node.label,
              ...(input.direction ? { direction: input.direction } : {}),
            },
          },
        ],
      });
    } finally {
      setBusy(false);
    }
  };

  const renderHorizontalNode = (node: GrillTopicNode) => {
    const hasChildren = node.children.length > 0;
    const isCollapsed = collapsed.has(node.id);
    const isSelected = selectedNode?.id === node.id;
    const badge = STATUS_STYLE[node.status];
    const descendantCount = hasChildren ? countDescendants(node) : 0;
    const qCount = matchQuestionsToBranch(node, openQuestions).length;

    return (
      <div key={node.id} className="flex items-center">
        {/* biome-ignore lint/a11y/useSemanticElements: card contains nested interactive buttons */}
        <div
          role="button"
          tabIndex={0}
          onClick={() => setSelectedNodeId(node.id)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              setSelectedNodeId(node.id);
            }
          }}
          className="at-surface relative w-60 shrink-0 cursor-pointer border p-3 text-xs transition hover:opacity-95"
          style={
            isSelected
              ? {
                  borderColor: "var(--accent-bg)",
                  backgroundColor: "var(--accent-subtle)",
                  boxShadow: "0 0 0 1px var(--accent-bg)",
                }
              : undefined
          }
        >
          <div className="flex items-start justify-between gap-2">
            <span className="font-semibold leading-snug">{node.label}</span>
            {hasChildren && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  toggleCollapse(node.id);
                }}
                className="at-btn-secondary flex h-5 w-5 shrink-0 items-center justify-center p-0"
                aria-label={isCollapsed ? "Expand branch" : "Fold branch"}
              >
                {isCollapsed ? (
                  <ChevronRight className="h-3 w-3" />
                ) : (
                  <ChevronDown className="h-3 w-3" />
                )}
              </button>
            )}
          </div>

          {node.note && (
            <p className="at-text-support mt-1 line-clamp-2 text-[11px] leading-snug">
              {node.note}
            </p>
          )}

          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-1.5">
            <div className="relative inline-block">
              <HoverTip
                heading={badge.label}
                body={
                  canWrite && node.lineIndex !== undefined
                    ? `${badge.description} Click to change it.`
                    : badge.description
                }
              >
                {canWrite && node.lineIndex !== undefined ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={(e) => {
                      e.stopPropagation();
                      setStatusMenuNodeId((prev) =>
                        prev === node.id ? null : node.id,
                      );
                    }}
                    className="cursor-pointer border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase hover:opacity-80"
                    style={{
                      backgroundColor: badge.bg,
                      borderColor: badge.border,
                      color: badge.text,
                    }}
                  >
                    {badge.label}
                  </button>
                ) : (
                  <span
                    className="border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase"
                    style={{
                      backgroundColor: badge.bg,
                      borderColor: badge.border,
                      color: badge.text,
                    }}
                  >
                    {badge.label}
                  </span>
                )}
              </HoverTip>

              {statusMenuNodeId === node.id &&
                canWrite &&
                node.lineIndex !== undefined && (
                  // biome-ignore lint/a11y/useKeyWithClickEvents: menu stops propagation to parent card
                  <div
                    role="menu"
                    className="at-surface at-border absolute top-full left-0 z-40 mt-1 flex items-center gap-1 border p-1"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {ALL_TOPIC_STATUSES.map((st) => {
                      const stStyle = STATUS_STYLE[st];
                      const isCurrent = st === node.status;
                      return (
                        <button
                          key={st}
                          type="button"
                          role="menuitem"
                          title={stStyle.description}
                          onClick={() => {
                            setStatusMenuNodeId(null);
                            if (
                              st === node.status ||
                              node.lineIndex === undefined
                            )
                              return;
                            void handleUpdateBody(
                              updateTopicStatusInMarkdown(
                                page.body,
                                node.lineIndex,
                                st,
                              ),
                            );
                          }}
                          className={`border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase transition hover:opacity-90 ${
                            isCurrent ? "ring-1 ring-current" : ""
                          }`}
                          style={{
                            backgroundColor: stStyle.bg,
                            borderColor: stStyle.border,
                            color: stStyle.text,
                          }}
                        >
                          {stStyle.label}
                        </button>
                      );
                    })}
                  </div>
                )}
            </div>

            <div className="flex items-center gap-1.5 font-mono text-[10px]">
              {qCount > 0 && (
                <span
                  className="inline-flex items-center gap-0.5 border px-1.5 py-0.5 font-semibold"
                  style={{
                    backgroundColor: "var(--warn-subtle)",
                    borderColor: "var(--warn-border)",
                    color: "var(--warn-text)",
                  }}
                >
                  <HelpCircle className="h-2.5 w-2.5" />
                  {qCount}
                </span>
              )}
              {hasChildren && isCollapsed && (
                <span className="at-text-muted">+{descendantCount}</span>
              )}
            </div>
          </div>
        </div>

        {hasChildren && !isCollapsed && (
          <div className="flex items-center">
            <div className="at-border-subtle h-px w-6 border-t" />
            <div className="at-border-subtle flex flex-col gap-3 border-l pl-6">
              {node.children.map((child) => renderHorizontalNode(child))}
            </div>
          </div>
        )}
      </div>
    );
  };

  /** Nobody would find these in a branch. */
  const otherQuestions = inNoBranch.length > 0 && (
    <div
      className="space-y-2 pt-1"
      data-atelier-component="grilling-tree-other-questions"
    >
      <div className="at-text-muted flex items-center gap-1.5 font-mono text-[10px] font-bold tracking-wider uppercase">
        <HelpCircle className="h-3.5 w-3.5" />
        Open questions that are in no branch ({inNoBranch.length})
      </div>
      {renderQuestions?.(inNoBranch)}
    </div>
  );

  if (tree.length === 0) {
    return (
      <section
        className="at-surface at-text-support space-y-3 border border-dashed p-5 text-xs"
        data-atelier-component="grilling-tree-block"
      >
        <div className="flex items-center gap-2 font-semibold">
          <GitBranch className="h-4 w-4" />
          <span>Grilling tree</span>
        </div>
        <p className="mt-1">
          Write a Markdown list, and mark each item with <code>[frontier]</code>
          , <code>[open]</code>, <code>[settled]</code>, or{" "}
          <code>[parked]</code> to see it as a tree.
        </p>
        {otherQuestions}
      </section>
    );
  }

  return (
    <section
      className="at-surface space-y-4 border p-4"
      data-atelier-component="grilling-tree-block"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <GitBranch
            className="h-4 w-4"
            style={{ color: "var(--accent-text)" }}
          />
          <h3 className="text-xs font-bold tracking-wider uppercase">
            Grilling tree
          </h3>
          <span className="at-text-muted font-mono text-[11px]">
            Select a branch to answer its questions, or to add to it
          </span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={expandAll}
            className="at-btn-secondary inline-flex items-center gap-1 px-2 py-0.5 text-[11px]"
          >
            <Maximize2 className="h-3 w-3" />
            Expand
          </button>
          <button
            type="button"
            onClick={collapseAll}
            className="at-btn-secondary inline-flex items-center gap-1 px-2 py-0.5 text-[11px]"
          >
            <Minimize2 className="h-3 w-3" />
            Fold
          </button>
        </div>
      </div>

      <div className="at-subtle overflow-x-auto border p-5">
        <div className="inline-flex min-w-max flex-col gap-4">
          {tree.map((root) => renderHorizontalNode(root))}
        </div>
      </div>

      {selectedNode && (
        <div
          className="at-subtle space-y-3 border p-4"
          style={{ borderColor: "var(--accent-bg)" }}
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="at-text-muted font-mono text-[10px] uppercase">
                Selected: {selectedNode.path.join(" → ")}
              </div>
              <h4 className="mt-0.5 text-sm font-bold">{selectedNode.label}</h4>
              {selectedNode.note && (
                <p className="at-text-support mt-0.5 text-xs">
                  {selectedNode.note}
                </p>
              )}
            </div>
            {canSend && (
              <div className="flex shrink-0 items-center gap-1.5">
                <HoverTip
                  heading="Grill this branch"
                  body="An agent asks you what is still open here, and adds branches for it."
                  align="right"
                >
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      void handleGrillBranch({ node: selectedNode })
                    }
                    className="at-btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold disabled:opacity-40"
                  >
                    <Flame className="h-3.5 w-3.5" />
                    Grill this branch
                  </button>
                </HoverTip>
              </div>
            )}
          </div>

          {canSend && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const trimmed = direction.trim();
                if (!trimmed) return;
                void handleGrillBranch({
                  node: selectedNode,
                  direction: trimmed,
                });
                setDirection("");
              }}
              className="flex items-center gap-2"
            >
              <Compass className="at-text-muted h-4 w-4 shrink-0" />
              <input
                type="text"
                value={direction}
                onChange={(e) => setDirection(e.target.value)}
                placeholder={`What to look at, for example: compare a CLI with an MCP server`}
                className="at-input min-w-0 flex-1 px-2.5 py-1.5 text-xs"
              />
              <AgentChoice
                compact
                snapshot={snapshot}
                value={agent}
                onChange={setAgent}
                auto={{ action: "grill" }}
              />
              <button
                type="submit"
                disabled={busy || !direction.trim()}
                className="at-btn-secondary px-3 py-1.5 text-xs font-semibold disabled:opacity-40"
              >
                Steer
              </button>
            </form>
          )}

          {branchQuestions.length > 0 ? (
            <div className="space-y-2 pt-1">
              <div className="at-text-muted flex items-center gap-1.5 font-mono text-[10px] font-bold tracking-wider uppercase">
                <HelpCircle className="h-3.5 w-3.5" />
                Open questions in this branch ({branchQuestions.length})
              </div>
              {renderQuestions?.(branchQuestions)}
            </div>
          ) : (
            <p className="at-text-muted text-xs">
              No open questions in this branch. Choose{" "}
              <span className="font-semibold">Grill this branch</span> to get
              some, or say what to look at and choose{" "}
              <span className="font-semibold">Steer</span>.
            </p>
          )}
        </div>
      )}
      {otherQuestions}
    </section>
  );
}
