import {
  AlertTriangle,
  Archive,
  ArrowRight,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Clock,
  FileText,
  Flame,
  Inbox,
  Link2,
  Maximize2,
  Minimize2,
  Paperclip,
  PauseCircle,
  Pencil,
  Play,
  PlayCircle,
  Plus,
  Save,
  Scale,
  Send,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
  X,
  XCircle,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  type ChangeEvent,
  type DragEvent,
  Fragment,
  useRef,
  useState,
} from "react";
import {
  AgentChoice,
  AwaitedRecordLink,
  type BlockRenderProps,
  type ClientSnapshot,
  cancelSignal,
  contributorUrl,
  deleteRecord,
  emitSignal,
  handledBy,
  InitiativeLink,
  isStaticReadOnlyMode,
  MarkdownViewer,
  type PlaceholderRenderProps,
  type PlaybookClient,
  type PlaybookViewsSpec,
  reconcileArtifacts,
  type SidebarViewRenderProps,
  type SidebarViewSpec,
  TaskWaitNotice,
  upsertRecord,
  useDraft,
  useWarnBeforeLeaving,
  WithAgentChoice,
} from "../../client.ts";
import {
  awaitedRecords,
  type CollectionRecord,
  type Comment,
  evaluatePhaseCompletion,
  isRecordedLink,
  type Page,
  pageArtifactId,
  recordAnchor,
  recordArtifactId,
  selectRelevantCollectionRecords,
} from "../../model/index.ts";
import { AtelierImpactView, impactBadge } from "./AtelierImpactView.tsx";
import { ChainList } from "./chain-list.tsx";
import { CarriesOut, ChainStrip } from "./chain-strip.tsx";
import {
  artifactsOf,
  chainsOf,
  openQuestionsOn,
  stepAnchor,
} from "./chains.ts";
import {
  checkNeededFor,
  type DecisionCheck,
  doubtAbout,
} from "./decision-checks.ts";
import { DecisionProblems } from "./decision-problems.tsx";
import {
  correctionOrigin,
  decisionOrigin,
  hasOpenTask,
  pagesWithEarlierVersion,
} from "./decision-tasks.ts";
import { groupByTopic, topicOf } from "./decision-topics.ts";
import {
  GRILLING_MARK,
  grillingOf,
  markedByGrilling,
  pagesWithOpenQuestions,
} from "./grilling-state.ts";
import {
  GrillDialog,
  GrillingStatus,
  GrillPhaseDialog,
  grillingSectionMarks,
  planGrillingNotice,
} from "./grilling-status.tsx";
import { HyperagenticGrillingTreeBlock } from "./grilling-tree.tsx";
import { PLAYBOOK_ID } from "./id.ts";
import { IterationChains, savedRecordsOf } from "./iteration-chains.tsx";
import { CHECK_MEASURES_ACTION } from "./measures.ts";
import { neededSteps } from "./needed-steps.ts";
import { isReview, lacksReview } from "./plan-review.ts";
import {
  actionableStepsOf,
  leftBehind,
  openStepTasks,
  PLAN_STEP_ORIGIN,
} from "./plan-step-tasks.ts";
import { StartPage } from "./StartPage.tsx";
import type {
  Approval,
  BuildReport,
  Decision,
  Diagram,
  ExecutablePlan,
  GlossaryTerm,
  Grilling,
  PlanStep,
  PlanStepStatus,
  Question,
  Source,
  SourceAttachment,
} from "./schemas.ts";

const PLAYBOOK = { playbook: PLAYBOOK_ID };

// --- 1. Inline SVG / Mermaid Diagram Canvas (used by [[hyperagentic:diagram:<id>]] embed & Diagrams sidebar view) ---

const NEUTRAL_DIAGRAM_TONE = {
  fill: "var(--bg-surface)",
  stroke: "var(--border-default)",
  text: "var(--text-default)",
  regionFill: "var(--bg-surface)",
} as const;

const DIAGRAM_TONES: Record<
  string,
  {
    readonly fill: string;
    readonly stroke: string;
    readonly text: string;
    readonly regionFill: string;
  }
> = {
  neutral: NEUTRAL_DIAGRAM_TONE,
  accent: {
    fill: "var(--accent-subtle)",
    stroke: "var(--accent-bg)",
    text: "var(--accent-text)",
    regionFill: "var(--accent-subtle)",
  },
  success: {
    fill: "var(--positive-subtle)",
    stroke: "var(--positive-border)",
    text: "var(--positive-text)",
    regionFill: "var(--positive-subtle)",
  },
  warning: {
    fill: "var(--warn-subtle)",
    stroke: "var(--warn-border)",
    text: "var(--warn-text)",
    regionFill: "var(--warn-subtle)",
  },
};

function rectBorderPoint(
  node: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  },
  target: { readonly x: number; readonly y: number },
  pad = 0,
): { readonly x: number; readonly y: number } {
  const cx = node.x + node.width / 2;
  const cy = node.y + node.height / 2;
  const dx = target.x - cx;
  const dy = target.y - cy;
  if (dx === 0 && dy === 0) return { x: cx, y: cy };
  const hw = node.width / 2 + pad;
  const hh = node.height / 2 + pad;
  const tx = dx !== 0 ? hw / Math.abs(dx) : Number.POSITIVE_INFINITY;
  const ty = dy !== 0 ? hh / Math.abs(dy) : Number.POSITIVE_INFINITY;
  const t = Math.min(tx, ty);
  return { x: cx + dx * t, y: cy + dy * t };
}

function HyperagenticDiagramView({
  diagram,
  comments = [],
  onSelectTarget,
  onNavigatePage,
}: {
  readonly diagram: Diagram;
  readonly comments?: readonly Comment[];
  readonly onSelectTarget?: PlaceholderRenderProps["onSelectTarget"];
  readonly onNavigatePage?: (slug: string) => void;
}) {
  const [zoom, setZoom] = useState(1);
  const [expanded, setExpanded] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const countFor = (id: string) =>
    comments.filter(
      (c) =>
        c.status !== "resolved" &&
        (c.target.id === `${diagram.id}:${id}` || c.target.id === id),
    ).length;

  const selectItem = (
    kind: "diagram" | "diagram-node" | "diagram-edge" | "diagram-region",
    id: string,
    label: string,
  ) => {
    setSelectedId(id);
    onSelectTarget?.({
      kind,
      id: `${diagram.id}:${id}`,
      artifactId: recordArtifactId("diagrams", diagram.id),
      label: `${diagram.title} → ${label}`,
    });
  };

  if (diagram.kind === "mermaid" && diagram.mermaidSource) {
    return (
      <div
        className={`at-surface border ${
          expanded ? "fixed inset-6 z-40 flex flex-col" : ""
        }`}
        data-atelier-component="diagram-card"
        data-atelier-artifact={recordArtifactId("diagrams", diagram.id)}
      >
        <div className="at-border-subtle flex items-center justify-between border-b px-4 py-3">
          <div>
            <h3 className="text-sm font-semibold">{diagram.title}</h3>
            {diagram.description && (
              <p className="at-text-support text-xs">{diagram.description}</p>
            )}
          </div>
          <span className="at-subtle border px-1.5 py-0.5 font-mono text-[10px]">
            {diagram.id}
          </span>
        </div>
        <div className="p-4">
          <MarkdownViewer
            content={`\`\`\`mermaid\n${diagram.mermaidSource}\n\`\`\``}
            {...(onNavigatePage ? { onNavigatePage } : {})}
          />
        </div>
      </div>
    );
  }

  const spec = diagram.svgSpec;
  if (!spec) {
    return (
      <div className="at-subtle border p-3 text-xs">
        Diagram <code>{diagram.id}</code> has no spec.
      </div>
    );
  }
  const { width, height } = spec.viewBox;
  const nodeMap = new Map(spec.nodes.map((n) => [n.id, n]));

  return (
    <div
      className={`at-surface border ${
        expanded ? "fixed inset-6 z-40 flex flex-col" : ""
      }`}
      data-atelier-component="diagram-card"
      data-atelier-target={`diagram:${diagram.id}`}
      data-atelier-artifact={recordArtifactId("diagrams", diagram.id)}
    >
      <div className="at-border-subtle flex items-center justify-between gap-2 border-b px-4 py-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold">{diagram.title}</h3>
          {diagram.description && (
            <p className="at-text-support text-xs">{diagram.description}</p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() =>
              setZoom((z) => Math.max(0.5, Number((z - 0.15).toFixed(2))))
            }
            className="at-btn-secondary p-1.5"
            title="Zoom out"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <span className="at-text-support w-11 text-center font-mono text-xs font-medium">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() =>
              setZoom((z) => Math.min(2, Number((z + 0.15).toFixed(2))))
            }
            className="at-btn-secondary p-1.5"
            title="Zoom in"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setExpanded((e) => !e)}
            className="at-btn-secondary p-1.5"
            title={expanded ? "Collapse" : "Expand"}
          >
            {expanded ? (
              <Minimize2 className="h-3.5 w-3.5" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      </div>
      <div
        className={`at-subtle overflow-auto p-4 ${expanded ? "min-h-0 flex-1" : ""}`}
        data-atelier-component="diagram-canvas"
      >
        <div style={{ width: `${Math.round(zoom * 100)}%`, minWidth: "100%" }}>
          <svg
            viewBox={`-16 -16 ${width + 32} ${height + 32}`}
            className="block h-auto w-full select-none"
            role="img"
            aria-label={diagram.title}
          >
            <defs>
              <marker
                id={`arrow-${diagram.id}`}
                viewBox="0 0 10 10"
                refX="9"
                refY="5"
                markerWidth="7"
                markerHeight="7"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="var(--text-muted)" />
              </marker>
              <marker
                id={`arrow-selected-${diagram.id}`}
                viewBox="0 0 10 10"
                refX="9"
                refY="5"
                markerWidth="7"
                markerHeight="7"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.5 L 10 5 L 0 8.5 z" fill="var(--accent-bg)" />
              </marker>
            </defs>

            {spec.regions.map((r) => {
              const tone =
                DIAGRAM_TONES[r.tone ?? "neutral"] ?? NEUTRAL_DIAGRAM_TONE;
              const isSelected = selectedId === r.id;
              const pinCount = countFor(r.id);
              return (
                // biome-ignore lint/a11y/useSemanticElements: SVG <g> cannot be a <button>
                <g
                  key={r.id}
                  data-id={r.id}
                  role="button"
                  tabIndex={0}
                  className="cursor-pointer"
                  onKeyDown={(ev) => {
                    if (ev.key === "Enter" || ev.key === " ") {
                      selectItem("diagram-region", r.id, r.label);
                    }
                  }}
                  onClick={() => selectItem("diagram-region", r.id, r.label)}
                >
                  <rect
                    x={r.x}
                    y={r.y}
                    width={r.width}
                    height={r.height}
                    fill={tone.regionFill}
                    fillOpacity={0.35}
                    stroke={isSelected ? "var(--accent-bg)" : tone.stroke}
                    strokeWidth={isSelected ? 2 : 1.25}
                    strokeDasharray="6 4"
                  />
                  <clipPath id={`clip-${diagram.id}-${r.id}`}>
                    <rect
                      x={r.x + 8}
                      y={r.y}
                      width={Math.max(24, r.width - 24)}
                      height={28}
                    />
                  </clipPath>
                  <text
                    x={r.x + 12}
                    y={r.y + 20}
                    fill={tone.text}
                    fontSize={11}
                    fontWeight={700}
                    letterSpacing="0.02em"
                    clipPath={`url(#clip-${diagram.id}-${r.id})`}
                  >
                    {r.label}
                  </text>
                  {pinCount > 0 && (
                    <g
                      transform={`translate(${r.x + r.width - 14}, ${r.y + 14})`}
                    >
                      <rect
                        x={-10}
                        y={-9}
                        width={20}
                        height={18}
                        fill="var(--accent-bg)"
                      />
                      <text
                        textAnchor="middle"
                        y={4}
                        fill="#ffffff"
                        fontSize={10}
                        fontWeight={700}
                      >
                        {pinCount}
                      </text>
                    </g>
                  )}
                </g>
              );
            })}

            {spec.nodes.map((n) => {
              const tone =
                DIAGRAM_TONES[n.tone ?? "neutral"] ?? NEUTRAL_DIAGRAM_TONE;
              const isSelected = selectedId === n.id;
              const pinCount = countFor(n.id);
              const centerY = n.y + n.height / 2;
              return (
                // biome-ignore lint/a11y/useSemanticElements: SVG <g> cannot be a <button>
                <g
                  key={n.id}
                  data-id={n.id}
                  role="button"
                  tabIndex={0}
                  className="cursor-pointer"
                  onKeyDown={(ev) => {
                    if (ev.key === "Enter" || ev.key === " ") {
                      selectItem("diagram-node", n.id, n.label);
                    }
                  }}
                  onClick={() => selectItem("diagram-node", n.id, n.label)}
                >
                  <rect
                    x={n.x}
                    y={n.y}
                    width={n.width}
                    height={n.height}
                    fill={tone.fill}
                    stroke={isSelected ? "var(--accent-bg)" : tone.stroke}
                    strokeWidth={isSelected ? 2.25 : 1.5}
                  />
                  <text
                    x={n.x + n.width / 2}
                    y={n.subtitle ? centerY - 4 : centerY + 4}
                    textAnchor="middle"
                    fill={tone.text}
                    fontSize={13}
                    fontWeight={600}
                  >
                    {n.label}
                  </text>
                  {n.subtitle && (
                    <text
                      x={n.x + n.width / 2}
                      y={centerY + 14}
                      textAnchor="middle"
                      fill="var(--text-support)"
                      fontSize={11}
                    >
                      {n.subtitle}
                    </text>
                  )}
                  {pinCount > 0 && (
                    <g
                      transform={`translate(${n.x + n.width - 6}, ${n.y + 6})`}
                    >
                      <rect
                        x={-10}
                        y={-9}
                        width={20}
                        height={18}
                        fill="var(--accent-bg)"
                      />
                      <text
                        textAnchor="middle"
                        y={4}
                        fill="#ffffff"
                        fontSize={10}
                        fontWeight={700}
                      >
                        {pinCount}
                      </text>
                    </g>
                  )}
                </g>
              );
            })}

            {spec.edges.map((e) => {
              const from = nodeMap.get(e.from);
              const to = nodeMap.get(e.to);
              if (!from || !to) return null;
              const fromCenter = {
                x: from.x + from.width / 2,
                y: from.y + from.height / 2,
              };
              const toCenter = {
                x: to.x + to.width / 2,
                y: to.y + to.height / 2,
              };
              const a = rectBorderPoint(from, toCenter, 1);
              const b = rectBorderPoint(to, fromCenter, 3);
              const dx = b.x - a.x;
              const dy = b.y - a.y;
              const isMostlyVertical = Math.abs(dy) > Math.abs(dx) * 1.4;
              const midX = (a.x + b.x) / 2;
              const midY = (a.y + b.y) / 2;
              const isSelected = selectedId === e.id;
              const labelText = e.label ?? "";
              const labelWidth = Math.max(36, labelText.length * 6.2 + 12);
              const labelX = isMostlyVertical
                ? midX + labelWidth / 2 + 8
                : midX;
              const labelY = isMostlyVertical ? midY - 2 : midY;
              return (
                // biome-ignore lint/a11y/useSemanticElements: SVG <g> cannot be a <button>
                <g
                  key={e.id}
                  data-id={e.id}
                  role="button"
                  tabIndex={0}
                  className="cursor-pointer"
                  onKeyDown={(ev) => {
                    if (ev.key === "Enter" || ev.key === " ") {
                      selectItem(
                        "diagram-edge",
                        e.id,
                        e.label ?? `${e.from} → ${e.to}`,
                      );
                    }
                  }}
                  onClick={() =>
                    selectItem(
                      "diagram-edge",
                      e.id,
                      e.label ?? `${e.from} → ${e.to}`,
                    )
                  }
                >
                  <line
                    x1={a.x}
                    y1={a.y}
                    x2={b.x}
                    y2={b.y}
                    stroke="transparent"
                    strokeWidth={12}
                  />
                  <line
                    x1={a.x}
                    y1={a.y}
                    x2={b.x}
                    y2={b.y}
                    stroke={
                      isSelected ? "var(--accent-bg)" : "var(--text-muted)"
                    }
                    strokeWidth={isSelected ? 2.5 : 1.6}
                    strokeDasharray={e.dashed ? "5 4" : undefined}
                    markerEnd={`url(#${isSelected ? "arrow-selected" : "arrow"}-${diagram.id})`}
                  />
                  {labelText && (
                    <g transform={`translate(${labelX}, ${labelY})`}>
                      <rect
                        x={-labelWidth / 2}
                        y={-9}
                        width={labelWidth}
                        height={18}
                        fill="var(--bg-page)"
                        stroke="var(--border-subtle)"
                        strokeWidth={1}
                      />
                      <text
                        textAnchor="middle"
                        y={3.5}
                        fill="var(--text-support)"
                        fontSize={10}
                        fontWeight={500}
                      >
                        {labelText}
                      </text>
                    </g>
                  )}
                </g>
              );
            })}
          </svg>
        </div>
      </div>
    </div>
  );
}

// --- 2. Open Questions Block ---

const RECORD_TEXT_SIZES = {
  text: "[&_li]:text-[14px] [&_li]:leading-relaxed [&_ol]:my-2 [&_ol]:text-[14px] [&_p]:my-2 [&_p]:text-[14px] [&_p]:leading-relaxed [&_ul]:my-2 [&_ul]:text-[14px]",
  detail:
    "[&_li]:text-[13px] [&_li]:leading-relaxed [&_ol]:my-2 [&_ol]:text-[13px] [&_p]:my-2 [&_p]:text-[13px] [&_p]:leading-relaxed [&_ul]:my-2 [&_ul]:text-[13px]",
  xs: "[&_li]:text-xs [&_li]:leading-relaxed [&_ol]:my-1.5 [&_ol]:text-xs [&_p]:my-1.5 [&_p]:text-xs [&_p]:leading-relaxed [&_ul]:my-1.5 [&_ul]:text-xs",
  note: "[&_li]:text-[11px] [&_li]:leading-relaxed [&_ol]:my-1 [&_ol]:text-[11px] [&_p]:my-1 [&_p]:text-[11px] [&_p]:leading-relaxed [&_ul]:my-1 [&_ul]:text-[11px]",
} as const;

/** The text of a record field (question, plan, step, or report). It is Markdown, smaller than on a page. */
function RecordText({
  text,
  size = "text",
  muted = false,
}: {
  readonly text: string;
  readonly size?: keyof typeof RECORD_TEXT_SIZES;
  readonly muted?: boolean;
}) {
  return (
    <div
      className={`${RECORD_TEXT_SIZES[size]} ${
        muted ? "at-text-muted [&_.at-text-support]:text-inherit" : ""
      } [&_.at-markdown>:first-child]:mt-0 [&_.at-markdown>:last-child]:mb-0`}
    >
      <MarkdownViewer content={text} />
    </div>
  );
}

function QuestionCardList({
  questions,
  snapshot,
  onReload,
}: {
  readonly questions: readonly Question[];
  readonly snapshot: ClientSnapshot;
  readonly onReload: () => void;
}) {
  if (questions.length === 0) return null;
  return (
    <div className="space-y-3">
      {questions.map((q) => (
        <QuestionCard
          key={q.id}
          question={q}
          snapshot={snapshot}
          onReload={onReload}
        />
      ))}
    </div>
  );
}

const NO_ANSWER: { readonly picks: readonly string[]; readonly note: string } =
  { picks: [], note: "" };

function QuestionCard({
  question: q,
  snapshot,
  onReload,
}: {
  readonly question: Question;
  readonly snapshot: ClientSnapshot;
  readonly onReload: () => void;
}) {
  const [answer, setAnswer] = useDraft(`answer:${q.id}`, NO_ANSWER);
  const { picks: chosen, note } = answer;
  const isMulti = q.kind === "multi-choice";
  const [agent, setAgent] = useState("");
  // Work that waits for this answer goes on with the agent that asked.
  const isAwaited =
    snapshot.signals.some((s) =>
      s.tasks.some(
        (t) =>
          t.status === "waiting" &&
          awaitedRecords(t).some(
            (r) => r.collection === "questions" && r.id === q.id,
          ),
      ),
    ) ||
    (snapshot.records.grillings ?? []).some((r) => {
      const { status, rounds } = r.data as unknown as Grilling;
      return status === "running" && rounds.at(-1)?.questions.includes(q.id);
    });

  const submitAnswer = async () => {
    const res = await fetch(
      contributorUrl(PLAYBOOK, `questions/${q.id}/answer`),
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          selectedOptionIds: chosen,
          freeText: note,
          emitSignal: true,
          ...(agent && !isAwaited ? { agent } : {}),
        }),
      },
    );
    if (res.ok) setAnswer(NO_ANSWER);
    onReload();
  };

  return (
    <div
      id={recordAnchor(q.id)}
      data-atelier-artifact={recordArtifactId("questions", q.id)}
      className="at-surface scroll-mt-20 space-y-2.5 border p-4 text-xs"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[15px] font-bold">
          <MarkdownViewer content={q.title} inline />
        </span>
        <span
          className="shrink-0 whitespace-nowrap border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase"
          style={
            q.reversalCost === "one-way"
              ? {
                  backgroundColor: "var(--danger-subtle)",
                  borderColor: "var(--danger-border)",
                  color: "var(--danger-text)",
                }
              : {
                  backgroundColor: "var(--bg-subtle)",
                  borderColor: "var(--border-default)",
                  color: "var(--text-support)",
                }
          }
        >
          {q.reversalCost === "one-way" ? "One-way door" : "Cheap"}
        </span>
      </div>
      {q.prompt && <RecordText text={q.prompt} />}
      {q.options.length > 0 && (
        <div className="space-y-1.5">
          {q.options.map((opt) => {
            const checked = chosen.includes(opt.id);
            return (
              <label
                key={opt.id}
                className="at-subtle flex cursor-pointer items-start gap-2.5 border p-3"
              >
                <input
                  className="mt-1 shrink-0"
                  type={isMulti ? "checkbox" : "radio"}
                  name={`q-${q.id}`}
                  checked={checked}
                  onChange={() => {
                    setAnswer((current) => ({
                      ...current,
                      picks: !isMulti
                        ? [opt.id]
                        : checked
                          ? current.picks.filter((x) => x !== opt.id)
                          : [...current.picks, opt.id],
                    }));
                  }}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-[14px] font-semibold">
                    <MarkdownViewer content={opt.label} inline />
                    {opt.recommended && (
                      <span
                        className="shrink-0 whitespace-nowrap border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase"
                        style={{
                          backgroundColor: "var(--accent-subtle)",
                          borderColor: "var(--accent-bg)",
                          color: "var(--accent-text)",
                        }}
                      >
                        Recommended
                      </span>
                    )}
                  </div>
                  {opt.description && (
                    <div className="mt-1">
                      <RecordText text={opt.description} size="detail" />
                    </div>
                  )}
                </div>
              </label>
            );
          })}
        </div>
      )}
      <div className="flex items-center gap-2">
        <input
          type="text"
          value={note}
          onChange={(e) =>
            setAnswer((current) => ({ ...current, note: e.target.value }))
          }
          placeholder="Add a note, or write your own answer"
          className="at-input min-w-0 flex-1 px-2.5 py-1.5 text-xs"
        />
        {!isAwaited && (
          <AgentChoice
            compact
            snapshot={snapshot}
            value={agent}
            onChange={setAgent}
            auto={
              q.askedIn === "cli"
                ? { external: true }
                : {
                    action:
                      chosen.length > 0 && !note.trim()
                        ? "record-choice"
                        : "answer-question",
                  }
            }
          />
        )}
        <button
          type="button"
          onClick={() => void submitAnswer()}
          className="at-btn-primary px-3 py-1.5 text-xs font-semibold"
        >
          Answer
        </button>
      </div>
    </div>
  );
}

/** One question, on the page that it is about. After the answer, the page still says what it was. */
function QuestionPlaceholder({
  id,
  snapshot,
  readOnly = false,
}: PlaceholderRenderProps) {
  const found = snapshot?.records.questions?.find((r) => r.id === id);
  if (!snapshot || !found) {
    return (
      <div className="at-subtle at-text-muted border px-3 py-2 font-mono text-xs">
        This question is not there: <code>{id}</code>
      </div>
    );
  }
  const question = found.data as unknown as Question;
  if (question.status === "open" && readOnly) {
    return (
      <div className="at-subtle space-y-2 border p-4 text-xs">
        <div className="font-semibold">{question.title}</div>
        {question.prompt && <RecordText text={question.prompt} />}
        {question.options.length > 0 && (
          <ul className="list-disc space-y-0.5 pl-5">
            {question.options.map((o) => (
              <li key={o.id}>{o.label}</li>
            ))}
          </ul>
        )}
        <p className="at-text-muted">It was not answered yet.</p>
      </div>
    );
  }
  if (question.status === "open") {
    // The page loads again by itself when the answer is saved.
    return (
      <QuestionCard
        question={question}
        snapshot={snapshot}
        onReload={() => {}}
      />
    );
  }
  const { selectedOptionIds = [], freeText = "" } = question.answer ?? {};
  const chosen = question.options
    .filter((o) => selectedOptionIds.includes(o.id))
    .map((o) => o.label);
  return (
    <div
      id={recordAnchor(question.id)}
      className="at-subtle scroll-mt-20 border p-4 text-xs"
    >
      <div className="font-semibold">{question.title}</div>
      <p className="mt-1">
        You answered: {[...chosen, freeText].filter(Boolean).join(". ")}
      </p>
    </div>
  );
}

function PhaseQuestionsBlock({ page, snapshot, onReload }: BlockRenderProps) {
  const openQs = openQuestionsOn(page, snapshot);
  if (openQs.length === 0) return null;

  return (
    <div className="space-y-3" data-atelier-component="phase-questions-block">
      <h3 className="at-text-muted font-mono text-xs font-bold tracking-wider uppercase">
        Open questions ({openQs.length})
      </h3>
      <QuestionCardList
        questions={openQs}
        snapshot={snapshot}
        onReload={onReload}
      />
    </div>
  );
}

// --- 3. Grilling Tree Block ---

function GrillingTreeBlock(props: BlockRenderProps) {
  return (
    <HyperagenticGrillingTreeBlock
      {...props}
      renderQuestions={(qs) => (
        <QuestionCardList
          questions={qs}
          snapshot={props.snapshot}
          onReload={props.onReload}
        />
      )}
    />
  );
}

// --- 4. Executable Plan Block ---

const PLAN_STEP_BADGE: Record<
  PlanStepStatus,
  {
    readonly label: string;
    readonly bg: string;
    readonly fg: string;
    readonly border: string;
  }
> = {
  done: {
    label: "Done",
    bg: "var(--positive-subtle)",
    fg: "var(--positive-text)",
    border: "var(--positive-text)",
  },
  "in-progress": {
    label: "In progress",
    bg: "var(--accent-subtle)",
    fg: "var(--accent-text)",
    border: "var(--accent-bg)",
  },
  "on-hold": {
    label: "On hold",
    bg: "var(--warn-subtle)",
    fg: "var(--warn-text)",
    border: "var(--warn-border)",
  },
  blocked: {
    label: "Blocked",
    bg: "var(--danger-subtle)",
    fg: "var(--danger-text)",
    border: "var(--danger-text)",
  },
  waiting: {
    label: "Needs you",
    bg: "var(--warn-subtle)",
    fg: "var(--warn-text)",
    border: "var(--warn-border)",
  },
  pending: {
    label: "To do",
    bg: "var(--bg-subtle)",
    fg: "var(--text-muted)",
    border: "var(--border-subtle)",
  },
};

/** What kind of work a step is, what has to come first, and when it is done. */
function StepRequirements({
  step,
  plan,
}: {
  readonly step: PlanStep;
  readonly plan: ExecutablePlan;
}) {
  const isDone = step.status === "done";
  const nameOf = (id: string) => {
    const index = plan.steps.findIndex((s) => s.id === id);
    if (index >= 0) return `#${index + 1} ${plan.steps[index]?.title}`;
    return plan.archivedSteps?.find((s) => s.id === id)?.title ?? id;
  };
  // A finished step from before roles existed does not need one any more.
  if (isDone && !step.role) return null;
  return (
    <div
      data-atelier-component="plan-step-requirements"
      className="at-text-muted mt-1.5 space-y-1 text-[11px]"
    >
      <p>
        {step.role ? (
          <>
            Role{" "}
            <code style={{ color: "var(--text-default)" }}>{step.role}</code>
          </>
        ) : (
          "No role, so only external agents take this step"
        )}
        {step.dependsOn && step.dependsOn.length > 0 && (
          <> · After {step.dependsOn.map(nameOf).join(", ")}</>
        )}
      </p>
      {step.acceptance &&
        step.acceptance.length > 0 &&
        !step.result?.checks && (
          <ul className="list-disc space-y-0.5 pl-4">
            {step.acceptance.map((text) => (
              <li key={text}>
                <MarkdownViewer content={text} inline />
              </li>
            ))}
          </ul>
        )}
    </div>
  );
}

const CHECK_RESULTS = {
  passed: { label: "Passed", color: "var(--positive-text)" },
  failed: { label: "Failed", color: "var(--danger-text)" },
  "not-run": { label: "Not run", color: "var(--warn-text)" },
} as const;

function CheckLabel({
  result,
}: {
  readonly result: keyof typeof CHECK_RESULTS;
}) {
  const { label, color } = CHECK_RESULTS[result];
  return (
    <span className="font-semibold" style={{ color }}>
      {label}
    </span>
  );
}

const REPORT_STATUS: Readonly<Record<BuildReport["status"], string>> = {
  pending: "Not finished",
  passed: "Passed",
  partial: "Partly done",
  blocked: "Blocked",
};

/** What the last execution of the plan came to. */
function BuildReportBlock({
  plan,
  report,
}: {
  readonly plan: ExecutablePlan;
  readonly report: BuildReport | undefined;
}) {
  if (!report?.summary) return null;
  const lists = [
    { title: "Not done yet", items: report.remainingWork ?? [] },
    { title: "Blocked by", items: report.blockers ?? [] },
    { title: "Different from the plan", items: report.deviations ?? [] },
  ].filter((l) => l.items.length > 0);
  return (
    <div
      id="plan-report"
      data-atelier-component="build-report"
      className="at-surface scroll-mt-20 border p-6 text-xs"
    >
      <h4 className="text-sm font-semibold">
        Build report: {REPORT_STATUS[report.status] ?? report.status}
      </h4>
      <p className="at-text-muted mt-0.5 text-[11px]">
        {new Date(report.updatedAt).toLocaleString()}
      </p>
      <div className="mt-2">
        <RecordText text={report.summary} size="xs" />
      </div>
      {(report.checkResults ?? []).length > 0 && (
        <ul className="mt-3 space-y-1">
          {report.checkResults.map(({ checkId, passed, notRun, details }) => {
            const check = plan.checks.find((c) => c.id === checkId);
            return (
              <li key={checkId} title={check?.description}>
                <CheckLabel
                  result={notRun ? "not-run" : passed ? "passed" : "failed"}
                />{" "}
                <MarkdownViewer content={check?.label ?? checkId} inline />
                {details && (
                  <span className="at-text-muted">
                    : <MarkdownViewer content={details} inline />
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {lists.map(({ title, items }) => (
        <div key={title} className="mt-3">
          <h5 className="font-semibold">{title}</h5>
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            {items.map((item) => (
              <li key={item}>
                <MarkdownViewer content={item} inline />
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

/** What an agent left behind for others, next to its summary. */
/** How often the findings of a review went back, and why it stopped. */
function RoundsOfReview({
  step: { rounds, status, result },
  steps,
}: {
  readonly step: PlanStep;
  readonly steps: readonly PlanStep[];
}) {
  if (!rounds) return null;
  const { max, sent } = rounds;
  const titleOf = (id: string) => steps.find((s) => s.id === id)?.title ?? id;
  const stopped =
    status !== "blocked" || max === 0
      ? null
      : !result?.about?.length
        ? "The review names no step to correct, so the plan stopped and you decide."
        : sent.length >= max
          ? `${max === 1 ? "The only round is" : `All ${max} rounds are`} used, so the plan stopped and you decide.`
          : "A step to correct cannot start now, so the plan stopped and you decide.";
  if (sent.length === 0 && !stopped) return null;
  return (
    <div
      data-atelier-component="review-rounds-done"
      className="at-text-muted mt-1 space-y-1 text-[11px]"
    >
      {sent.length > 0 && (
        <details>
          <summary className="cursor-pointer">
            Findings sent back: {sent.length}
            {sent.length <= max ? ` of ${max}` : ""}{" "}
            {Math.max(sent.length, max) === 1 ? "round" : "rounds"}
          </summary>
          <ol className="mt-1 space-y-2 pl-4">
            {sent.map(({ at, text, about }, i) => (
              <li key={at}>
                <span className="font-semibold">
                  Round {i + 1}, to{" "}
                  {about.map((id) => `“${titleOf(id)}”`).join(", ")}
                </span>
                <RecordText text={text} size="note" muted />
              </li>
            ))}
          </ol>
        </details>
      )}
      {stopped && <p>{stopped}</p>}
    </div>
  );
}

function StepResult({
  result: { next, changes, checks = [] },
}: {
  readonly result: NonNullable<PlanStep["result"]>;
}) {
  const names = [...(changes?.files ?? []), ...(changes?.artifacts ?? [])];
  const total = changes ? changes.fileCount + changes.artifacts.length : 0;
  return (
    <div
      data-atelier-component="plan-step-result"
      className="at-text-muted mt-1 space-y-1 text-[11px]"
    >
      {checks.length > 0 && (
        <ul className="space-y-0.5">
          {checks.map(({ check, result, note }) => (
            <li key={check}>
              <CheckLabel result={result} />{" "}
              <MarkdownViewer content={check} inline />
              {note && (
                <>
                  {" ("}
                  <MarkdownViewer content={note} inline />
                  {")"}
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {next && (
        <RecordText text={`For the next agent: ${next}`} size="note" muted />
      )}
      {total > 0 && (
        <details>
          <summary className="cursor-pointer">
            {total === 1 ? "1 change" : `${total} changes`} while it ran
          </summary>
          <ul className="mt-1 space-y-0.5 pl-4 font-mono text-[10px]">
            {names.map((name) => (
              <li key={name} className="break-all">
                {name}
              </li>
            ))}
            {total > names.length && <li>and {total - names.length} more</li>}
          </ul>
        </details>
      )}
    </div>
  );
}

function ExecutablePlanBlock({
  page,
  snapshot,
  onReload,
  onNavigateView,
}: BlockRenderProps) {
  const plan = snapshot.records.plan?.[0]?.data as unknown as
    | ExecutablePlan
    | undefined;
  const report = snapshot.records.report?.[0]?.data as unknown as
    | BuildReport
    | undefined;
  const [busyId, setBusyId] = useState<string | null>(null);
  const [launching, setLaunching] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [planAgent, setPlanAgent] = useState("");
  const [stepAgents, setStepAgents] = useState<Record<string, string>>({});
  const [maxRounds, setMaxRounds] = useState(3);
  const readOnly = isStaticReadOnlyMode();

  if (!plan) {
    return (
      <div id="section-plan" className="at-surface scroll-mt-20 border p-6">
        <h3 className="text-sm font-semibold">Plan</h3>
        <p className="at-text-support mt-2 text-xs">
          There are no steps yet. Choose Write the plan from the pages, or ask
          an agent for a plan.
        </p>
      </div>
    );
  }

  const totalSteps = plan.steps.length;
  const doneSteps = plan.steps.filter(
    (s) => (s.status ?? "pending") === "done",
  ).length;
  const onHoldSteps = plan.steps.filter((s) => s.status === "on-hold").length;
  const blockedSteps = plan.steps.filter((s) => s.status === "blocked").length;
  const waitingSteps = plan.steps.filter((s) => s.status === "waiting").length;
  const stepTasks = openStepTasks(snapshot.signals, snapshot.initiative.id);
  const actionableSteps = actionableStepsOf(plan, stepTasks);
  const marked = markedByGrilling(grillingOf(snapshot.records, page.slug));
  const grillingNotice =
    actionableSteps.length > 0 ? planGrillingNotice(snapshot, page.slug) : null;
  const archivedSteps = plan.archivedSteps ?? [];
  const needed = neededSteps(plan, snapshot.pages, snapshot.iterations);
  const neededCount = archivedSteps.filter((s) => needed.has(s.id)).length;
  const pct =
    totalSteps === 0 ? 100 : Math.round((doneSteps / totalSteps) * 100);

  const patchStep = async (stepId: string, status: PlanStepStatus) => {
    setBusyId(stepId);
    try {
      await fetch(
        contributorUrl(PLAYBOOK, `plan/steps/${encodeURIComponent(stepId)}`),
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status }),
        },
      );
      onReload();
    } finally {
      setBusyId(null);
    }
  };

  const toggleStep = (step: PlanStep) => {
    const next: PlanStepStatus =
      (step.status ?? "pending") === "done" ? "pending" : "done";
    return patchStep(step.id, next);
  };

  const toggleHold = (step: PlanStep) => {
    const next: PlanStepStatus =
      step.status === "on-hold" ? "pending" : "on-hold";
    return patchStep(step.id, next);
  };

  const runSteps = (stepIds?: readonly string[]) =>
    send("plan/execute", { maxRounds, ...(stepIds ? { stepIds } : {}) });
  const sendBack = (stepId: string) =>
    send(`plan/steps/${encodeURIComponent(stepId)}/send-back`, {});

  const send = async (path: string, body: object) => {
    setLaunching(true);
    setNotice(null);
    try {
      const res = await fetch(contributorUrl(PLAYBOOK, path), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...body,
          agents: Object.fromEntries(
            plan.steps.map((s) => [s.id, stepAgents[s.id] ?? planAgent]),
          ),
        }),
      });
      const { error, missing = [] } = (await res.json()) as {
        readonly error?: string;
        readonly missing?: readonly {
          readonly title: string;
          readonly needs: string;
        }[];
      };
      setNotice(
        error ??
          (missing.length > 0
            ? `Not sent: ${missing.map((m) => `"${m.title}" needs "${m.needs}" first`).join(", ")}.`
            : null),
      );
      onReload();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setLaunching(false);
    }
  };

  const handleArchiveDone = async () => {
    setArchiving(true);
    try {
      await fetch(contributorUrl(PLAYBOOK, "plan/archive-done"), {
        method: "POST",
      });
      onReload();
    } finally {
      setArchiving(false);
    }
  };

  const handleClearArchive = async () => {
    setArchiving(true);
    try {
      await fetch(contributorUrl(PLAYBOOK, "plan/archived"), {
        method: "DELETE",
      });
      setHistoryOpen(false);
      onReload();
    } finally {
      setArchiving(false);
    }
  };

  return (
    <div
      id="section-plan"
      className="space-y-5 scroll-mt-20"
      data-atelier-component="plan-execution-panel"
    >
      {/* Header + Progress + Archive Done + Execute Actionable */}
      <div className="at-surface border p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="at-text-muted font-mono text-[11px] uppercase tracking-wider">
              Plan
            </div>
            <h3 className="mt-1 text-base font-bold tracking-tight">
              <MarkdownViewer content={plan.title} inline />
            </h3>
            {plan.intent && (
              <div className="mt-1.5">
                <RecordText text={plan.intent} size="text" />
              </div>
            )}
          </div>

          <div className="flex max-w-full shrink-0 flex-wrap items-center gap-2">
            {!readOnly && doneSteps > 0 && (
              <button
                type="button"
                disabled={archiving}
                onClick={() => void handleArchiveDone()}
                data-atelier-component="archive-done-btn"
                title="Move the finished steps out of the way. They stay at the end of the plan."
                className="at-btn-secondary inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold disabled:opacity-50"
              >
                <Archive className="h-3.5 w-3.5" />
                {archiving ? "Archiving…" : `Archive ${doneSteps} done`}
              </button>
            )}
            {!readOnly && actionableSteps.length > 0 && (
              <AgentChoice
                label="All steps"
                snapshot={snapshot}
                value={planAgent}
                onChange={(agent) => {
                  setPlanAgent(agent);
                  setStepAgents({});
                }}
              />
            )}
            {!readOnly && actionableSteps.some(isReview) && (
              <label
                className="at-text-support inline-flex items-center gap-1.5 text-xs"
                title="If a review fails and names the steps to correct, its findings go back to their agents, and the review runs again. After this many rounds, the plan stops and you decide. Each round can cost money."
              >
                Rounds after a failed review
                <select
                  value={maxRounds}
                  onChange={(e) => setMaxRounds(Number(e.target.value))}
                  data-atelier-component="review-rounds"
                  className="at-input border px-2 py-1.5 text-xs"
                >
                  {[0, 1, 2, 3, 4, 5, 10].map((n) => (
                    <option key={n} value={n}>
                      {n === 0 ? "None" : n}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {actionableSteps.length > 0 ? (
              <button
                type="button"
                disabled={readOnly || launching}
                onClick={() => void runSteps()}
                data-atelier-component="execute-plan-btn"
                className="at-btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5" />
                {launching
                  ? "Sending…"
                  : `Execute ${actionableSteps.length} ${actionableSteps.length === 1 ? "step" : "steps"}`}
              </button>
            ) : (
              <span
                className="inline-flex items-center gap-1.5 border px-3 py-1.5 text-xs font-semibold"
                style={{
                  backgroundColor: "var(--positive-subtle)",
                  borderColor: "var(--positive-text)",
                  color: "var(--positive-text)",
                }}
              >
                <Check className="h-3.5 w-3.5" />
                {totalSteps === 0
                  ? "No open steps"
                  : doneSteps === totalSteps
                    ? `All ${totalSteps} steps are done`
                    : stepTasks.size > 0
                      ? "Sent to the agent"
                      : onHoldSteps > 0 && blockedSteps > 0
                        ? `${onHoldSteps} on hold, ${blockedSteps} blocked`
                        : onHoldSteps > 0
                          ? `${onHoldSteps} on hold`
                          : `${blockedSteps} blocked`}
              </span>
            )}
          </div>
        </div>

        {notice && (
          <p
            role="alert"
            data-atelier-component="plan-notice"
            className="mt-3 text-xs"
            style={{ color: "var(--warn-text)" }}
          >
            {notice}
          </p>
        )}

        {/* Progress Bar */}
        <div className="mt-5 space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium">
              {actionableSteps.length} to do
              {onHoldSteps > 0 ? ` · ${onHoldSteps} on hold` : ""}
              {stepTasks.size > waitingSteps
                ? ` · ${stepTasks.size - waitingSteps} with the agent`
                : ""}
              {waitingSteps > 0 ? ` · ${waitingSteps} needs you` : ""}
              {blockedSteps > 0 ? ` · ${blockedSteps} blocked` : ""}
              {doneSteps > 0 ? ` · ${doneSteps} done` : ""}
              {archivedSteps.length > 0
                ? ` · ${archivedSteps.length} archived`
                : ""}
            </span>
            <span className="at-text-muted font-mono">{pct}%</span>
          </div>
          <div className="at-subtle h-2 w-full overflow-hidden">
            <div
              className="h-full transition-all"
              style={{
                width: `${pct}%`,
                backgroundColor:
                  actionableSteps.length === 0
                    ? "var(--positive-text)"
                    : "var(--accent-bg)",
              }}
            />
          </div>
        </div>
      </div>

      {/* Interactive Todo Checklist */}
      {plan.steps.length > 0 && (
        <div id="plan-steps" className="at-surface scroll-mt-20 border p-6">
          <div>
            <h4 className="text-sm font-semibold">
              Steps ({doneSteps} of {totalSteps} done)
            </h4>
            <p className="at-text-muted mt-0.5 text-xs">
              Mark a step as done yourself, put it on hold, or send it to an
              agent.
            </p>
            {!readOnly && grillingNotice && (
              <p
                className="mt-2 border px-3 py-2 text-xs"
                style={{
                  backgroundColor: "var(--warn-subtle)",
                  borderColor: "var(--warn-border)",
                  color: "var(--warn-text)",
                }}
                data-atelier-component="plan-not-grilled"
              >
                {grillingNotice}
              </p>
            )}
            {!readOnly && lacksReview(plan.steps) && (
              <p
                className="mt-2 border px-3 py-2 text-xs"
                style={{
                  backgroundColor: "var(--warn-subtle)",
                  borderColor: "var(--warn-border)",
                  color: "var(--warn-text)",
                }}
                data-atelier-component="plan-without-review"
              >
                This plan changes code, but no upcoming step reviews it. You can
                still execute it, or ask for a review step in a comment.
              </p>
            )}
          </div>

          <div className="at-border-subtle mt-4 divide-y">
            {plan.steps.map((step, idx) => {
              const status: PlanStepStatus = step.status ?? "pending";
              const isDone = status === "done";
              const task = stepTasks.get(step.id);
              const taskStatus = task?.status;
              const after =
                status === "blocked" && !task
                  ? leftBehind(plan, step.id, (id) => stepTasks.has(id))
                  : [];
              const toFix =
                status === "blocked" && !task
                  ? (step.result?.about ?? []).map((id) => ({
                      id,
                      title:
                        [...plan.steps, ...archivedSteps].find(
                          (s) => s.id === id,
                        )?.title ?? id,
                    }))
                  : [];
              const badge = PLAN_STEP_BADGE[status] ?? PLAN_STEP_BADGE.pending;
              return (
                <div
                  key={step.id}
                  id={stepAnchor(step.id)}
                  className="at-border-subtle flex scroll-mt-20 items-start gap-3 py-3.5 first:pt-0 last:pb-0"
                >
                  <button
                    type="button"
                    disabled={readOnly || busyId === step.id}
                    onClick={() => void toggleStep(step)}
                    aria-label={
                      isDone
                        ? `Mark ${step.title} pending`
                        : `Mark ${step.title} done`
                    }
                    className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center border transition"
                    style={
                      isDone
                        ? {
                            backgroundColor: "var(--positive-subtle)",
                            borderColor: "var(--positive-text)",
                            color: "var(--positive-text)",
                          }
                        : {
                            backgroundColor: "var(--bg-subtle)",
                            borderColor: "var(--border-default)",
                            color: "var(--text-muted)",
                          }
                    }
                  >
                    {isDone ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : status === "on-hold" ? (
                      <PauseCircle className="h-3.5 w-3.5" />
                    ) : status === "in-progress" ? (
                      <Clock className="h-3 w-3" />
                    ) : status === "blocked" ? (
                      <XCircle className="h-3 w-3" />
                    ) : (
                      <Circle className="h-2.5 w-2.5 opacity-30" />
                    )}
                  </button>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="at-text-muted font-mono text-[11px]">
                          #{idx + 1}
                        </span>
                        <span
                          className={`text-sm font-medium ${
                            isDone
                              ? "line-through opacity-65"
                              : status === "on-hold"
                                ? "opacity-75"
                                : ""
                          }`}
                          style={{ color: "var(--text-default)" }}
                        >
                          <MarkdownViewer content={step.title} inline />
                        </span>
                        <span
                          className="border px-1.5 py-0.5 text-[10px] font-semibold"
                          style={{
                            backgroundColor: badge.bg,
                            color: badge.fg,
                            borderColor: badge.border,
                          }}
                        >
                          {badge.label}
                        </span>
                        {marked.has(step.id) && (
                          <span
                            data-atelier-component="plan-step-grilling-mark"
                            className="border px-1.5 py-0.5 text-[10px] font-semibold"
                            style={{
                              backgroundColor: "var(--accent-subtle)",
                              color: "var(--accent-text)",
                              borderColor: "var(--accent-bg)",
                            }}
                          >
                            {GRILLING_MARK}
                          </span>
                        )}
                        {(taskStatus === "running" ||
                          taskStatus === "ready") && (
                          <span
                            className="border px-1.5 py-0.5 text-[10px] font-semibold"
                            style={{
                              backgroundColor: "var(--accent-subtle)",
                              color: "var(--accent-text)",
                              borderColor: "var(--accent-bg)",
                            }}
                          >
                            {taskStatus === "running"
                              ? "Agent working"
                              : "Waiting for an agent"}
                          </span>
                        )}
                        {!task &&
                          (isDone || status === "blocked") &&
                          handledBy(snapshot, PLAN_STEP_ORIGIN, step.id) && (
                            <span
                              data-atelier-component="plan-step-agent"
                              className="at-text-muted text-[11px]"
                            >
                              {handledBy(snapshot, PLAN_STEP_ORIGIN, step.id)}
                            </span>
                          )}
                        {task && (
                          <span className="at-text-muted text-[11px]">
                            <TaskWaitNotice
                              snapshot={snapshot}
                              task={task}
                              readOnly={readOnly}
                            />
                          </span>
                        )}
                      </div>

                      {!readOnly && !isDone && (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={busyId === step.id}
                            onClick={() => void toggleHold(step)}
                            data-atelier-component="toggle-step-hold-btn"
                            title={
                              status === "on-hold"
                                ? "Resume step so the agent can execute it"
                                : "Put step on hold so the agent skips it during execution"
                            }
                            className="at-btn-secondary inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold disabled:opacity-50"
                          >
                            {status === "on-hold" ? (
                              <>
                                <PlayCircle className="h-3 w-3" />
                                Resume
                              </>
                            ) : (
                              <>
                                <PauseCircle className="h-3 w-3" />
                                Hold
                              </>
                            )}
                          </button>
                          {task && taskStatus === "ready" && (
                            <button
                              type="button"
                              onClick={() =>
                                void cancelSignal(
                                  task.id.slice(0, task.id.lastIndexOf(".")),
                                  task.id,
                                )
                                  .catch((err) => setNotice(String(err)))
                                  .finally(onReload)
                              }
                              title="Withdraw this step. You can send it again later."
                              className="at-btn-secondary px-2 py-1 text-[11px] font-semibold"
                            >
                              Cancel
                            </button>
                          )}
                          {toFix.length > 0 && (
                            <button
                              type="button"
                              disabled={launching}
                              onClick={() => void sendBack(step.id)}
                              data-atelier-component="send-back-btn"
                              title={`Send the findings to ${toFix.map((s) => `"${s.title}"`).join(", ")}. This step and the ones after it run again afterwards.`}
                              className="at-btn-primary px-2 py-1 text-[11px] font-semibold disabled:opacity-50"
                            >
                              Fix{" "}
                              {toFix.length === 1
                                ? `“${toFix[0]?.title}”`
                                : `${toFix.length} steps`}{" "}
                              and check again
                            </button>
                          )}
                          {after.length > 0 && (
                            <button
                              type="button"
                              disabled={launching}
                              onClick={() => void runSteps([step.id, ...after])}
                              title="Also send the steps that were left open because of this one"
                              className="at-btn-secondary px-2 py-1 text-[11px] font-semibold disabled:opacity-50"
                            >
                              Try again with {after.length} more
                            </button>
                          )}
                          {status !== "on-hold" && !task && (
                            <AgentChoice
                              compact
                              snapshot={snapshot}
                              value={stepAgents[step.id] ?? planAgent}
                              onChange={(agent) =>
                                setStepAgents((all) => ({
                                  ...all,
                                  [step.id]: agent,
                                }))
                              }
                              auto={{ role: step.role }}
                            />
                          )}
                          {status !== "on-hold" && !taskStatus && (
                            <button
                              type="button"
                              disabled={launching}
                              onClick={() => void runSteps([step.id])}
                              className="at-btn-secondary inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold disabled:opacity-50"
                            >
                              <Sparkles
                                className="h-3 w-3"
                                style={{ color: "var(--accent-text)" }}
                              />
                              {status === "blocked" ? "Try again" : "Run step"}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                    <CarriesOut step={step} snapshot={snapshot} />
                    {step.description && (
                      <div className="mt-1">
                        <RecordText text={step.description} size="detail" />
                      </div>
                    )}
                    <StepRequirements step={step} plan={plan} />
                    {step.note && (
                      <div className="mt-1">
                        <RecordText
                          text={`${status === "blocked" ? "Reason" : "Note"}: ${step.note}`}
                          size="note"
                          muted
                        />
                      </div>
                    )}
                    {step.findings && status === "pending" && (
                      <div className="mt-1">
                        <RecordText
                          text={`${step.findings.from === step.id ? "To check again:" : "To fix:"} ${step.findings.text}`}
                          size="note"
                          muted
                        />
                      </div>
                    )}
                    <RoundsOfReview
                      step={step}
                      steps={[...plan.steps, ...archivedSteps]}
                    />
                    {step.result && <StepResult result={step.result} />}
                    {status === "waiting" &&
                      awaitedRecords(step).map((ref) => (
                        <p key={ref.id} className="mt-1 text-xs">
                          <AwaitedRecordLink
                            snapshot={snapshot}
                            waitsFor={ref}
                            onOpen={onNavigateView}
                          />
                        </p>
                      ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <BuildReportBlock plan={plan} report={report} />

      {/* Completed History Archive */}
      {archivedSteps.length > 0 && (
        <div
          id="plan-archive"
          data-atelier-component="plan-archive-panel"
          className="at-surface scroll-mt-20 border p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setHistoryOpen((o) => !o)}
              className="flex items-center gap-2 text-left text-xs font-semibold"
            >
              {historyOpen ? (
                <ChevronDown className="at-text-muted h-4 w-4" />
              ) : (
                <ChevronRight className="at-text-muted h-4 w-4" />
              )}
              <Archive className="at-text-muted h-3.5 w-3.5" />
              <span>Archived steps ({archivedSteps.length})</span>
            </button>
            {!readOnly && (
              <button
                type="button"
                disabled={archiving || neededCount === archivedSteps.length}
                onClick={() => void handleClearArchive()}
                className="at-btn-secondary inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold disabled:opacity-50"
                title="Delete the archived steps for good"
              >
                <Trash2 className="h-3 w-3" />
                Delete archived steps
              </button>
            )}
          </div>
          {!readOnly && neededCount > 0 && (
            <p className="at-text-muted mt-2 text-[11px]">
              {neededCount === 1
                ? "1 step stays when you delete them, because it shows that the work for a page is done."
                : `${neededCount} steps stay when you delete them, because they show that the work for a page is done.`}{" "}
              You can delete {neededCount === 1 ? "it" : "them"} once an
              iteration has the page.
            </p>
          )}
          {historyOpen && (
            <div className="at-border-subtle mt-3 divide-y">
              {archivedSteps.map((step) => (
                <div
                  key={step.id}
                  className="at-border-subtle flex items-start justify-between gap-3 py-2.5 text-xs first:pt-0 last:pb-0"
                >
                  <div className="min-w-0 flex-1">
                    <div className="font-medium line-through opacity-75">
                      <MarkdownViewer content={step.title} inline />
                    </div>
                    <CarriesOut step={step} snapshot={snapshot} />
                    {step.description && (
                      <div className="mt-0.5 opacity-75">
                        <RecordText text={step.description} size="detail" />
                      </div>
                    )}
                    {step.note && (
                      <div className="mt-0.5">
                        <RecordText
                          text={`Note: ${step.note}`}
                          size="note"
                          muted
                        />
                      </div>
                    )}
                  </div>
                  {step.completedAt && (
                    <span className="at-text-muted shrink-0 font-mono text-[10px]">
                      {step.completedAt.slice(0, 10)}
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Domain Invariants */}
      {plan.invariants.length > 0 && (
        <div
          id="plan-invariants"
          className="at-surface scroll-mt-20 border p-6"
        >
          <h4 className="flex items-center gap-2 text-sm font-semibold">
            <ShieldCheck
              className="h-4 w-4"
              style={{ color: "var(--accent-text)" }}
            />
            Invariants ({plan.invariants.length})
          </h4>
          <p className="at-text-muted mt-0.5 text-xs">
            What must always be true, whatever the steps change.
          </p>
          <ol className="at-border-subtle mt-4 divide-y">
            {plan.invariants.map((inv, idx) => (
              <li
                key={inv}
                className="at-border-subtle flex items-start gap-3 py-3 first:pt-0 last:pb-0"
              >
                <span className="at-subtle at-text-muted mt-0.5 inline-flex h-5 min-w-5 shrink-0 items-center justify-center border px-1 font-mono text-[10px] font-semibold">
                  {idx + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <RecordText text={inv} size="detail" />
                </div>
              </li>
            ))}
          </ol>
        </div>
      )}

      {/* Verification Checks */}
      {plan.checks.length > 0 && (
        <div id="plan-checks" className="at-surface scroll-mt-20 border p-6">
          <h4 className="flex items-center gap-2 text-sm font-semibold">
            <Terminal
              className="h-4 w-4"
              style={{ color: "var(--accent-text)" }}
            />
            Checks ({plan.checks.length})
          </h4>
          <p className="at-text-muted mt-0.5 text-xs">
            These have to pass, or the build report cannot say that the plan
            worked.
          </p>
          <div className="at-border-subtle mt-4 divide-y">
            {plan.checks.map((chk) => (
              <div
                key={chk.id}
                className="at-border-subtle flex flex-wrap items-start justify-between gap-3 py-3 first:pt-0 last:pb-0"
              >
                <div className="min-w-0 flex-1">
                  <span
                    className="at-subtle inline-block border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase"
                    style={{ color: "var(--accent-text)" }}
                  >
                    {chk.kind}
                  </span>
                  <div className="mt-1.5">
                    <RecordText
                      text={chk.description ?? chk.label ?? chk.id}
                      size="detail"
                    />
                  </div>
                </div>
                {chk.command && (
                  <code className="at-subtle shrink-0 border px-2.5 py-1 font-mono text-xs">
                    {chk.command}
                  </code>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// --- 5. Four Playbook-Owned Collection Link-Strip Blocks (`playbooks-own-the-lists-of-linked-records`) ---

function CollectionLinkStrip({
  label,
  collection,
  viewId,
  snapshot,
  onNavigateView,
}: {
  readonly label: string;
  readonly collection: string;
  readonly viewId: string;
  readonly snapshot: BlockRenderProps["snapshot"];
  readonly onNavigateView?: BlockRenderProps["onNavigateView"];
}) {
  const count = snapshot.records[collection]?.length ?? 0;
  return (
    <div className="at-surface flex items-center justify-between gap-3 border px-4 py-3 text-xs">
      <span className="at-text-support">
        <strong style={{ color: "var(--text-default)" }}>{label}</strong> ·{" "}
        {count}
      </span>
      <button
        type="button"
        onClick={() => onNavigateView?.(viewId)}
        className="at-btn-secondary px-2.5 py-1 text-xs font-semibold"
      >
        Open {label}
      </button>
    </div>
  );
}

// --- 6. Sidebar Artifact Views ---

const HYPERAGENTIC_SIDEBAR_VIEWS: readonly SidebarViewSpec[] = [
  // Record search lands on the assessment and measures in Atelier Impact.
  ...(["assessment", "measures"] as const).map(
    (collection): SidebarViewSpec => ({
      id: collection,
      label: "Atelier Impact",
      collection,
      phaseBadgeCount: () => null,
      render: ({ snapshot, onReload }) => (
        <AtelierImpactView
          report={snapshot.impact}
          snapshot={snapshot}
          onReload={onReload}
          initialTab="initiative"
        />
      ),
    }),
  ),
  {
    id: "chains",
    label: "Chains",
    phase: "discover",
    first: true,
    order: 0,
    badgeCount: (snap) => chainsOf(snap).filter((c) => c.gap).length,
    render: ChainList,
  },
  {
    id: "questions",
    label: "Questions",
    collection: "questions",
    order: 60,
    phaseBadgeCount: (phase, snap) => {
      const count = (snap.records.questions ?? []).filter((r) => {
        const q = r.data as unknown as Question;
        return q.phase === phase && q.status === "open";
      }).length;
      return count > 0 ? count : null;
    },
    render: ({ records, snapshot, onReload }) => {
      const all = records.map((r) => r.data as unknown as Question);
      const open = all.filter((q) => q.status === "open");
      const answered = all.filter((q) => q.status !== "open");
      return (
        <div className="mx-auto max-w-4xl space-y-3 pb-8">
          <h2 className="text-base font-bold">
            Open questions ({open.length})
          </h2>
          <QuestionCardList
            questions={open}
            snapshot={snapshot}
            onReload={onReload}
          />
          {answered.length > 0 && (
            <h3 className="pt-4 text-sm font-bold">
              Answered ({answered.length})
            </h3>
          )}
          {answered.map((q) => (
            <div
              key={q.id}
              id={recordAnchor(q.id)}
              className="at-surface scroll-mt-20 border p-4 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold">
                  <MarkdownViewer content={q.title} inline />
                </span>
                <div className="flex items-center gap-1.5">
                  <span
                    className="border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase"
                    style={
                      q.status === "open"
                        ? {
                            backgroundColor: "var(--warn-subtle)",
                            borderColor: "var(--warn-border)",
                            color: "var(--warn-text)",
                          }
                        : {
                            backgroundColor: "var(--positive-subtle)",
                            borderColor: "var(--positive-border)",
                            color: "var(--positive-text)",
                          }
                    }
                  >
                    {q.status} · {q.phase}
                  </span>
                  {q.reversalCost === "one-way" && (
                    <span
                      className="border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase"
                      style={{
                        backgroundColor: "var(--danger-subtle)",
                        borderColor: "var(--danger-border)",
                        color: "var(--danger-text)",
                      }}
                    >
                      One-way door
                    </span>
                  )}
                </div>
              </div>
              {q.prompt && (
                <div className="mt-1">
                  <RecordText text={q.prompt} size="detail" />
                </div>
              )}
              {q.answer && (
                <p className="mt-2 font-medium">
                  Answer: {q.answer.selectedOptionIds.join(", ")}{" "}
                  {q.answer.freeText && (
                    <MarkdownViewer content={q.answer.freeText} inline />
                  )}
                </p>
              )}
            </div>
          ))}
        </div>
      );
    },
  },
  {
    id: "decisions",
    label: "Decisions",
    phase: "discuss",
    collection: "decisions",
    order: 20,
    render: DecisionsView,
  },
  {
    id: "diagrams",
    label: "Diagrams",
    phase: "model",
    collection: "diagrams",
    order: 30,
    render: ({ records, comments, onSelectTarget, onNavigatePage }) => {
      const list = records.map((r) => r.data as unknown as Diagram);
      return (
        <div className="mx-auto max-w-5xl space-y-5 pb-8">
          <h2 className="text-base font-bold">Diagrams ({list.length})</h2>
          {list.map((d) => (
            <HyperagenticDiagramView
              key={d.id}
              diagram={d}
              comments={comments}
              onSelectTarget={onSelectTarget}
              onNavigatePage={onNavigatePage}
            />
          ))}
        </div>
      );
    },
  },
  {
    id: "glossary",
    label: "Glossary",
    phase: "model",
    collection: "glossary",
    order: 40,
    render: GlossaryView,
  },
  {
    id: "sources",
    label: "Sources",
    phase: "discover",
    collection: "sources",
    order: 50,
    render: SourcesView,
  },
];

/** Says how a decision was approved, and whether Atelier could check that. */
function DecisionApproval({
  approval,
  action = "approved",
}: {
  readonly approval: Approval;
  readonly action?: "approved" | "replaced" | "no-work";
}) {
  const reported = doubtAbout(approval);
  const what = {
    approved: approval.kind === "button" ? "accepted this" : "approved this",
    replaced: "replaced this",
    "no-work": "decided against work",
  }[action];
  const label = {
    comment: `You ${what} in a comment`,
    question: `You ${what} by answering a question`,
    message: `You ${what} in a message`,
    quote: `You ${what} in a message`,
    button: `You ${what} in the browser`,
  }[approval.kind];
  return (
    <div
      data-atelier-component="decision-approval"
      className="at-text-muted mt-2 border-l-2 pl-2 text-[11px]"
      style={{
        borderColor: reported ? "var(--warn-border)" : "var(--positive-text)",
      }}
    >
      <span>
        {label}
        {approval.at ? ` on ${approval.at.slice(0, 10)}` : ""}
        {approval.quote ? ": " : "."}
      </span>
      {approval.quote && <q>{approval.quote}</q>}
      {approval.kind === "message" && approval.id && (
        <InitiativeLink
          className="ml-1 underline"
          path={`/agents/tasks/${encodeURIComponent(approval.id.split(".")[0] ?? "")}`}
        >
          Show what you said
        </InitiativeLink>
      )}
      {reported && (
        <span className="block" style={{ color: "var(--warn-text)" }}>
          {reported}
        </span>
      )}
      {approval.confirmedAt && approval.kind !== "button" && (
        <span className="block" style={{ color: "var(--positive-text)" }}>
          You confirmed this on {approval.confirmedAt.slice(0, 10)}.
        </span>
      )}
    </div>
  );
}

/** The pages that link to a decision. */
function DecisionPages({
  id,
  snapshot,
  onNavigatePage,
}: Pick<SidebarViewRenderProps, "snapshot" | "onNavigatePage"> & {
  readonly id: string;
}) {
  const linked = new Set(
    snapshot.drift.edges
      .filter(
        (e) =>
          e.from === recordArtifactId("decisions", id) && isRecordedLink(e),
      )
      .map((e) => e.to),
  );
  const pages = snapshot.pages.filter((p) =>
    linked.has(pageArtifactId(p.slug)),
  );
  if (pages.length === 0) return null;
  return (
    <p
      data-atelier-component="decision-pages"
      className="at-text-muted mt-2 flex flex-wrap gap-x-2 text-[11px]"
    >
      Pages:
      {pages.map((p) => (
        <button
          key={p.slug}
          type="button"
          onClick={() => onNavigatePage(p.slug)}
          className="underline"
          style={{ color: "var(--accent-text)" }}
        >
          {p.title}
        </button>
      ))}
    </p>
  );
}

/**
 * Says which pages have an earlier version of a decision, so that the correction of them does not
 * surprise anybody.
 */
function EarlierVersionNote({
  pages,
  accepted,
}: {
  readonly pages: readonly Page[];
  readonly accepted: boolean;
}) {
  if (pages.length === 0) return null;
  const one = pages.length === 1;
  return (
    <p
      data-atelier-component="decision-earlier-version"
      className="at-text-support mb-2 text-xs"
    >
      {one ? "One page" : `${pages.length} pages`}{" "}
      {accepted ? "still" : "already"} {one ? "has" : "have"} the earlier
      version:{" "}
      {pages.map((p, i) => (
        <Fragment key={p.slug}>
          {i > 0 && (i === pages.length - 1 ? " and " : ", ")}
          <InitiativeLink
            path={`/pages/${p.slug}`}
            className="underline [color:var(--accent-text)]"
          >
            {p.title}
          </InitiativeLink>
        </Fragment>
      ))}
      .
      {!accepted &&
        ` An agent corrects ${one ? "it" : "them"} after you accept.`}
    </p>
  );
}

/** For an accepted decision whose correction nobody asked for, or whose task did not get done. */
function CorrectPagesButton({
  id,
  pages,
  snapshot,
  onSent,
}: {
  readonly id: string;
  readonly pages: readonly Page[];
  readonly snapshot: ClientSnapshot;
  readonly onSent: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  if (pages.length === 0) return null;
  const send = async (agent?: string) => {
    setError(
      await postDecision(id, "correct", { agent }).then(
        () => null,
        (err: Error) => err.message,
      ),
    );
    onSent();
  };
  return (
    <div className="mt-2">
      <EarlierVersionNote pages={pages} accepted />
      <WithAgentChoice snapshot={snapshot} auto={{ action: "apply-decision" }}>
        {({ chosenAgent }) => (
          <button
            type="button"
            onClick={() => void send(chosenAgent)}
            data-atelier-component="correct-pages-btn"
            title="Ask an agent to correct only these pages"
            className="at-btn-secondary px-3 py-1.5 text-xs font-semibold"
          >
            {pages.length === 1 ? "Correct this page" : "Correct these pages"}
          </button>
        )}
      </WithAgentChoice>
      {error && (
        <p className="mt-1 text-xs" style={{ color: "var(--danger-text)" }}>
          {error}
        </p>
      )}
    </div>
  );
}

function AcceptDecisionButton({
  id,
  revision,
  pages,
  snapshot,
  onAccepted,
}: {
  readonly snapshot: ClientSnapshot;
  readonly id: string;
  readonly revision: string | undefined;
  /** The pages with an earlier version, which an agent corrects after this. */
  readonly pages: readonly Page[];
  readonly onAccepted: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const accept = async (apply: boolean, agent?: string) => {
    setError(
      await postDecision(id, "accept", {
        revision,
        apply,
        agent,
        ...(!apply ? { expectedPages: pages.map((p) => p.slug) } : {}),
      }).then(
        () => null,
        (err: Error) => err.message,
      ),
    );
    onAccepted();
  };
  return (
    <div className="mt-2">
      <EarlierVersionNote pages={pages} accepted={false} />
      <button
        type="button"
        onClick={() => void accept(false)}
        data-atelier-component="accept-decision-btn"
        className="at-btn-primary px-3 py-1.5 text-xs font-semibold"
      >
        Accept
      </button>
      <span className="ml-2">
        <WithAgentChoice
          snapshot={snapshot}
          auto={{ action: "apply-decision" }}
        >
          {({ chosenAgent }) => (
            <button
              type="button"
              onClick={() => void accept(true, chosenAgent)}
              data-atelier-component="accept-and-apply-btn"
              title="Also ask an agent to update the pages that this decision affects"
              className="at-btn-secondary px-3 py-1.5 text-xs font-semibold"
            >
              Accept and apply
            </button>
          )}
        </WithAgentChoice>
      </span>
      {error && (
        <p className="mt-1 text-xs" style={{ color: "var(--danger-text)" }}>
          {error}
        </p>
      )}
    </div>
  );
}

/** Lets the user say that a decision is right, although something about it needs a check. */
function ConfirmDecisionButton({
  label,
  onConfirm,
  onConfirmed,
}: {
  readonly label: string;
  readonly onConfirm: () => Promise<unknown>;
  readonly onConfirmed: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const confirm = async () => {
    setSaving(true);
    try {
      await onConfirm();
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
    setSaving(false);
    onConfirmed();
  };
  return (
    <div className="mt-2">
      <button
        type="button"
        disabled={saving}
        onClick={() => void confirm()}
        data-atelier-component="confirm-decision-btn"
        className="at-btn-secondary px-3 py-1.5 text-xs font-semibold disabled:opacity-40"
      >
        {label}
      </button>
      {error && (
        <p className="mt-1 text-xs" style={{ color: "var(--danger-text)" }}>
          {error}
        </p>
      )}
    </div>
  );
}

/** Does what a button of a decision says, and throws why it could not. */
async function postDecision(
  id: string,
  action: "accept" | "confirm" | "correct",
  body: object,
) {
  const res = await fetch(
    contributorUrl(PLAYBOOK, `decisions/${encodeURIComponent(id)}/${action}`),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
  );
  if (res.ok) return;
  const failure = (await res.json().catch(() => ({}))) as { error?: string };
  throw new Error(failure.error ?? "This could not be saved.");
}

type DecisionFilter = DecisionCheck | "replaced" | "drifted";

const DECISION_CHECKS: readonly {
  readonly id: DecisionFilter;
  readonly label: string;
  readonly help: string;
}[] = [
  {
    id: "proposed",
    label: "To accept",
    help: "An agent proposed these. They do not count until you accept them.",
  },
  {
    id: "reported",
    label: "To check",
    help: "An agent says that you approved these, but Atelier did not see it. If the words are yours, confirm the decision. If not, comment on it.",
  },
  {
    id: "missing",
    label: "No approval",
    help: "These are accepted, but nothing shows that you approved them. Most are older than the rule that every accepted decision links to your approval. Confirm the ones that are right, and comment on the others.",
  },
  {
    id: "replaced",
    label: "Replaced",
    help: "These no longer apply, because a newer decision replaces them or because their work is finished. Agents do not follow them.",
  },
  {
    id: "drifted",
    label: "Drifted",
    help: "These build on another decision that changed later. Check whether they are still right.",
  },
];

const REVERSAL_COSTS = [
  { id: "one-way", label: "One-way door" },
  { id: "cheap", label: "Cheap" },
] as const;

function FilterButton({
  label,
  count,
  active,
  onClick,
}: {
  readonly label: string;
  readonly count: number;
  readonly active: boolean;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`px-2 py-1 text-[11px] font-semibold ${
        active ? "at-btn-primary" : "at-btn-secondary"
      }`}
    >
      {label} {count}
    </button>
  );
}

function DecisionsView({
  records,
  snapshot,
  onNavigatePage,
  onReload,
}: SidebarViewRenderProps) {
  const [check, setCheck] = useState<DecisionFilter | null>(null);
  const [cost, setCost] = useState<Decision["reversalCost"] | null>(null);
  const readOnly = isStaticReadOnlyMode();
  const revisions = new Map(records.map((r) => [r.id, r.revision]));
  const [search, setSearch] = useState("");
  const [topic, setTopic] = useState<string | null>(null);
  /** The decision that the user opened from another one. */
  const [shown, setShown] = useState<string | null>(null);
  /** The headings that the user folded or unfolded in the current selection. */
  const [toggled, setToggled] = useState<ReadonlySet<string>>(new Set());
  const all = records
    .map((r) => r.data as unknown as Decision)
    .sort((a, b) =>
      a.reversalCost === b.reversalCost
        ? a.id.localeCompare(b.id)
        : a.reversalCost === "one-way"
          ? -1
          : 1,
    );

  const titles = new Map(all.map((d) => [d.id, d.title]));
  /** The decisions that changed after this one was last checked. */
  const changedSources = new Map(
    snapshot.drift.nodes
      .filter((n) => n.drifted && n.collection === "decisions")
      .map((n) => [n.id, n.driftReasons]),
  );
  const changedFor = (id: string) =>
    changedSources.get(recordArtifactId("decisions", id));
  // A link to a replaced decision still opens it.
  const linkedTo = window.location.hash.slice(1);
  const needs = (dec: Decision, wanted: typeof check) => {
    const isReplaced = dec.status === "replaced";
    if (wanted === null) {
      return !isReplaced || recordAnchor(dec.id) === linkedTo;
    }
    if (wanted === "replaced") return isReplaced;
    return wanted === "drifted"
      ? !isReplaced && changedFor(dec.id) !== undefined
      : checkNeededFor(dec) === wanted;
  };
  const tasks = snapshot.signals
    .filter((s) => s.initiativeId === snapshot.initiative.id)
    .flatMap((s) => s.tasks);
  /** The same pages that the route behind **Accept** has corrected. */
  const withEarlierVersion = (id: string) => {
    const slugs = pagesWithEarlierVersion(id, {
      tasks,
      pages: snapshot.pages,
      drift: snapshot.drift,
    });
    return snapshot.pages.filter((p) => slugs.includes(p.slug));
  };
  const isCorrectionOnTheWay = ({ id, ...data }: Decision) =>
    hasOpenTask(tasks, decisionOrigin({ id, data })) ||
    hasOpenTask(tasks, correctionOrigin({ id, data }));
  const showDecision = (id: string) => {
    setCheck(null);
    setCost(null);
    setTopic(null);
    setSearch("");
    setShown(id);
    requestAnimationFrame(() =>
      document.getElementById(recordAnchor(id))?.scrollIntoView(),
    );
  };
  const costs = (dec: Decision, wanted: typeof cost) =>
    wanted === null || dec.reversalCost === wanted;

  const q = search.trim().toLowerCase();
  const filtered = all.filter((dec) => {
    if (!needs(dec, check) || !costs(dec, cost)) return false;
    if (topic !== null && topicOf(dec) !== topic) return false;
    if (q) {
      const hay =
        `${dec.id} ${dec.title} ${dec.verdict} ${dec.rationale ?? ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  const groups = groupByTopic(filtered);
  const selected = Boolean(check || cost || topic || q);
  const selection = [check, cost, topic, q, shown, linkedTo].join("|");
  /** Everything is folded at first, unless the user searches or follows a link. */
  const isOpen = (group: (typeof groups)[number]) => {
    const opensByItself =
      selected ||
      groups.length === 1 ||
      group.decisions.some(
        (d) => d.id === shown || recordAnchor(d.id) === linkedTo,
      );
    return opensByItself !== toggled.has(`${selection}|${group.topic}`);
  };
  const toggle = (name: string) => {
    const next = new Set(toggled);
    const key = `${selection}|${name}`;
    if (!next.delete(key)) next.add(key);
    setToggled(next);
  };

  return (
    <div className="mx-auto max-w-4xl space-y-3 pb-8">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-bold">
          Decisions ({filtered.length}/
          {all.filter((d) => d.status !== "replaced").length})
        </h2>
        <div className="flex flex-wrap items-center gap-1">
          {DECISION_CHECKS.map((c) => (
            <FilterButton
              key={c.id}
              label={c.label}
              count={all.filter((d) => needs(d, c.id) && costs(d, cost)).length}
              active={check === c.id}
              onClick={() => setCheck(check === c.id ? null : c.id)}
            />
          ))}
          <span className="at-text-muted px-1" aria-hidden="true">
            |
          </span>
          {REVERSAL_COSTS.map((c) => (
            <FilterButton
              key={c.id}
              label={c.label}
              count={
                all.filter((d) => needs(d, check) && costs(d, c.id)).length
              }
              active={cost === c.id}
              onClick={() => setCost(cost === c.id ? null : c.id)}
            />
          ))}
        </div>
      </div>

      {check && (
        <p className="at-text-support text-xs">
          {DECISION_CHECKS.find((c) => c.id === check)?.help}
        </p>
      )}

      {all.length > 0 && (
        <div className="flex flex-wrap gap-2">
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search decisions…"
            className="at-input min-w-48 flex-1 px-3 py-1.5 text-xs"
          />
          <select
            aria-label="Topic"
            value={topic ?? ""}
            onChange={(e) => setTopic(e.target.value || null)}
            className="at-input px-2 py-1.5 text-xs"
          >
            <option value="">All topics</option>
            {groupByTopic(all).map((g) => (
              <option key={g.topic} value={g.topic}>
                {g.topic}
              </option>
            ))}
          </select>
        </div>
      )}

      {filtered.length === 0 ? (
        <p className="at-surface at-text-muted border border-dashed p-5 text-xs">
          {all.length === 0
            ? "No decisions recorded yet."
            : "No matching decisions."}
        </p>
      ) : (
        <div className="space-y-3">
          {groups.map((group) => (
            <section key={group.topic} className="space-y-3">
              <h3>
                <button
                  type="button"
                  aria-expanded={isOpen(group)}
                  onClick={() => toggle(group.topic)}
                  className="at-subtle flex w-full items-center gap-2 border px-3 py-2 text-left text-sm font-bold"
                >
                  {isOpen(group) ? (
                    <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                  )}
                  <span className="flex-1">{group.topic}</span>
                  <span className="at-text-muted font-mono text-xs">
                    {group.decisions.length}
                  </span>
                </button>
              </h3>
              {isOpen(group) &&
                group.decisions.map((dec) => (
                  <div
                    key={dec.id}
                    id={recordAnchor(dec.id)}
                    data-atelier-target={`decision:${dec.id}`}
                    data-atelier-artifact={recordArtifactId(
                      "decisions",
                      dec.id,
                    )}
                    className="at-surface scroll-mt-20 border p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-semibold">{dec.title}</span>
                      <div className="flex items-center gap-1.5">
                        {dec.status === "proposed" && (
                          <span
                            className="border px-2 py-0.5 text-[11px] font-semibold"
                            style={{
                              backgroundColor: "var(--warn-subtle)",
                              borderColor: "var(--warn-border)",
                              color: "var(--warn-text)",
                            }}
                          >
                            To accept
                          </span>
                        )}
                        {dec.status === "replaced" && (
                          <span className="at-text-muted border px-2 py-0.5 text-[11px] font-semibold">
                            Replaced
                          </span>
                        )}
                        {changedFor(dec.id) && (
                          <span
                            className="inline-flex items-center gap-1 border px-2 py-0.5 text-[11px] font-semibold"
                            style={{
                              backgroundColor: "var(--warn-subtle)",
                              borderColor: "var(--warn-border)",
                              color: "var(--warn-text)",
                            }}
                          >
                            <AlertTriangle className="h-3 w-3" />
                            Drifted
                          </span>
                        )}
                        <span
                          className="border px-2 py-0.5 text-[11px] font-medium"
                          style={
                            dec.reversalCost === "one-way"
                              ? {
                                  backgroundColor: "var(--danger-subtle)",
                                  borderColor: "var(--danger-border)",
                                  color: "var(--danger-text)",
                                }
                              : {
                                  backgroundColor: "var(--bg-subtle)",
                                  borderColor: "var(--border-default)",
                                  color: "var(--text-support)",
                                }
                          }
                        >
                          {dec.reversalCost === "one-way"
                            ? "One-way door"
                            : "Cheap"}
                        </span>
                      </div>
                    </div>
                    <div className="mt-2 text-sm font-medium leading-relaxed">
                      <MarkdownViewer
                        content={dec.verdict}
                        inline
                        onNavigatePage={onNavigatePage}
                      />
                    </div>
                    {dec.rationale && (
                      <div className="at-text-support mt-1 text-xs leading-relaxed [&_li]:text-xs [&_p]:my-1.5 [&_p]:text-xs">
                        <MarkdownViewer
                          content={dec.rationale}
                          onNavigatePage={onNavigatePage}
                        />
                      </div>
                    )}
                    <DecisionProblems decision={dec} snapshot={snapshot} />
                    {dec.affectsNoPage ? (
                      <p className="at-text-muted mt-2 text-[11px]">
                        Affects no page.
                      </p>
                    ) : (
                      <DecisionPages
                        id={dec.id}
                        snapshot={snapshot}
                        onNavigatePage={onNavigatePage}
                      />
                    )}
                    {dec.replacement && (
                      <div className="at-border-subtle mt-2 border p-2 text-xs">
                        {dec.replacement.by && (
                          <p>
                            Replaced by{" "}
                            {dec.replacement.by.map((id, i) => (
                              <span key={id}>
                                {i > 0 && ", "}
                                <button
                                  type="button"
                                  onClick={() => showDecision(id)}
                                  className="underline"
                                  style={{ color: "var(--accent-text)" }}
                                >
                                  {titles.get(id) ?? id}
                                </button>
                              </span>
                            ))}
                          </p>
                        )}
                        {dec.replacement.reason && (
                          <p>{dec.replacement.reason}</p>
                        )}
                        <DecisionApproval
                          approval={dec.replacement.approval}
                          action="replaced"
                        />
                      </div>
                    )}
                    {dec.approval && (
                      <DecisionApproval approval={dec.approval} />
                    )}
                    {dec.noWorkApproval && (
                      <DecisionApproval
                        approval={dec.noWorkApproval}
                        action="no-work"
                      />
                    )}
                    {!dec.approval && dec.status === "accepted" && (
                      <p
                        className="mt-2 text-[11px]"
                        style={{ color: "var(--warn-text)" }}
                      >
                        Nothing shows that you approved this.
                      </p>
                    )}
                    {!readOnly &&
                      ["reported", "missing"].includes(
                        checkNeededFor(dec) ?? "",
                      ) && (
                        <ConfirmDecisionButton
                          label="Confirm"
                          onConfirm={() =>
                            postDecision(dec.id, "confirm", {
                              revision: revisions.get(dec.id),
                            })
                          }
                          onConfirmed={onReload}
                        />
                      )}
                    {changedFor(dec.id) && (
                      <div className="mt-2 text-[11px]">
                        <p style={{ color: "var(--warn-text)" }}>
                          Changed since this was last checked:{" "}
                          {changedFor(dec.id)
                            ?.map(
                              (r) =>
                                titles.get(
                                  r.upstreamId.split(":").at(-1) ?? "",
                                ) ?? r.upstreamLabel,
                            )
                            .join(", ")}
                        </p>
                        {!readOnly && (
                          <ConfirmDecisionButton
                            label="Still right"
                            onConfirm={() =>
                              reconcileArtifacts([
                                recordArtifactId("decisions", dec.id),
                              ])
                            }
                            onConfirmed={onReload}
                          />
                        )}
                      </div>
                    )}
                    {dec.status === "proposed" && !readOnly && (
                      <AcceptDecisionButton
                        id={dec.id}
                        revision={revisions.get(dec.id)}
                        pages={withEarlierVersion(dec.id)}
                        snapshot={snapshot}
                        onAccepted={onReload}
                      />
                    )}
                    {dec.status === "accepted" &&
                      !readOnly &&
                      !isCorrectionOnTheWay(dec) && (
                        <CorrectPagesButton
                          id={dec.id}
                          pages={withEarlierVersion(dec.id)}
                          snapshot={snapshot}
                          onSent={onReload}
                        />
                      )}
                  </div>
                ))}
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

function GlossaryView({ records, onNavigatePage }: SidebarViewRenderProps) {
  const [search, setSearch] = useState("");
  const [areaFilter, setAreaFilter] = useState("all");
  const all = records.map((r) => r.data as unknown as GlossaryTerm);
  const areas = Array.from(new Set(all.map((t) => t.area))).sort();
  const q = search.trim().toLowerCase();
  const filtered = all.filter((t) => {
    if (areaFilter !== "all" && t.area !== areaFilter) return false;
    if (q) {
      const hay =
        `${t.term} ${t.area} ${t.definition} ${(t.aliases ?? []).join(" ")}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return (
    <div className="at-surface mx-auto max-w-4xl border p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <BookOpen className="at-text-muted h-4 w-4" />
          <h2 className="text-sm font-semibold">
            Glossary ({filtered.length}/{all.length})
          </h2>
        </div>
      </div>
      {all.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search terms…"
            className="at-input min-w-44 flex-1 px-2.5 py-1.5 text-xs"
          />
          <select
            aria-label="Area"
            value={areaFilter}
            onChange={(e) => setAreaFilter(e.target.value)}
            className="at-input px-2 py-1.5 text-xs"
          >
            <option value="all">All areas ({all.length})</option>
            {areas.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
        </div>
      )}
      {filtered.length === 0 ? (
        <p className="at-text-muted text-xs">
          {all.length === 0 ? "No terms yet." : "No matching terms."}
        </p>
      ) : (
        <div className="space-y-2">
          {filtered.map((t) => (
            <div
              key={t.id}
              id={`term-${t.id}`}
              data-atelier-target={`glossary-term:${t.id}`}
              data-atelier-artifact={recordArtifactId("glossary", t.id)}
              className="at-subtle scroll-mt-20 border p-3 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-semibold">{t.term}</span>
                <span className="at-surface at-text-support border px-2 py-0.5 font-mono text-[10px]">
                  {t.area}
                </span>
              </div>
              <div className="at-text-support mt-1 leading-relaxed">
                <MarkdownViewer
                  content={t.definition}
                  inline
                  onNavigatePage={onNavigatePage}
                />
              </div>
              {t.aliases && t.aliases.length > 0 && (
                <div className="mt-1.5 flex flex-wrap items-center gap-1 text-[11px]">
                  <span className="at-text-muted">Also called:</span>
                  {t.aliases.map((alias) => (
                    <span
                      key={alias}
                      className="at-surface at-text-support border px-1.5 py-0.5 font-mono text-[10px]"
                    >
                      {alias}
                    </span>
                  ))}
                </div>
              )}
              {t.invariants && t.invariants.length > 0 && (
                <ul className="at-text-support mt-1.5 list-disc space-y-0.5 pl-4 text-[11px] leading-relaxed">
                  {t.invariants.map((inv) => (
                    <li key={`${t.id}-inv-${inv}`}>
                      <MarkdownViewer
                        content={inv}
                        inline
                        onNavigatePage={onNavigatePage}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function SourcesView({
  records,
  snapshot,
  onNavigatePage,
  onReload,
}: SidebarViewRenderProps) {
  const list = records.map((r) => r.data as unknown as Source);
  const [content, setContent] = useDraft("source", "");
  const [attachments, setAttachments] = useState<SourceAttachment[]>([]);
  useWarnBeforeLeaving(attachments.length > 0);
  const [isDragging, setIsDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [agent, setAgent] = useState("");
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [kindFilter, setKindFilter] = useState("all");
  const [editingId, setEditingId] = useDraft<string | null>(
    "edit-source",
    null,
  );
  const [editTitle, setEditTitle] = useDraft("edit-source-title", "");
  const [editUrl, setEditUrl] = useDraft("edit-source-url", "");
  const [editContent, setEditContent] = useDraft("edit-source-content", "");
  const [savingEdit, setSavingEdit] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const readOnly = isStaticReadOnlyMode();

  const readFiles = async (files: FileList | File[]) => {
    const loaded = await Promise.all(
      Array.from(files).map(
        (file) =>
          new Promise<SourceAttachment>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () =>
              resolve({
                id: `att-${crypto.randomUUID().slice(0, 8)}`,
                name: file.name,
                mimeType: file.type || "application/octet-stream",
                size: file.size,
                dataUrl: String(reader.result ?? ""),
              });
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(file);
          }),
      ),
    );
    setAttachments((prev) => [...prev, ...loaded]);
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      void readFiles(e.target.files);
      e.target.value = "";
    }
  };

  const handleDrop = (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      void readFiles(e.dataTransfer.files);
    }
  };

  const handleSend = async () => {
    const raw = content.trim();
    if (!raw && attachments.length === 0) return;

    const urlMatch = raw.match(/^https?:\/\/\S+$/i);
    const detectedUrl = urlMatch ? urlMatch[0] : undefined;
    const derivedTitle =
      raw
        .split("\n")
        .map((l) => l.replace(/^#+\s*/, "").trim())
        .find((l) => l.length > 0)
        ?.slice(0, 72) ||
      attachments[0]?.name ||
      "Note";
    const derivedKind: Source["kind"] =
      attachments.length > 0 ? "upload" : detectedUrl ? "link" : "note";

    setBusy(true);
    try {
      const id = `src-${crypto.randomUUID().slice(0, 8)}`;
      await upsertRecord(
        PLAYBOOK,
        "sources",
        {
          id,
          title: derivedTitle,
          kind: derivedKind,
          content: raw,
          ...(detectedUrl ? { url: detectedUrl } : {}),
          ...(attachments.length > 0 ? { attachments } : {}),
          addedAt: new Date().toISOString(),
        },
        id,
      );

      await emitSignal({
        signalTarget: "workspace",
        tasks: [
          {
            action: "fetch-source",
            phase: "discover",
            target: { kind: "source", id, label: derivedTitle },
            ...(agent ? { chosenAgent: agent } : {}),
            message:
              raw ||
              `Read the source "${derivedTitle}" with its ${attachments.length} files, and use it for the pages.`,
            metadata: {
              sourceId: id,
              ...(detectedUrl ? { url: detectedUrl } : {}),
              ...(attachments.length > 0
                ? { attachmentNames: attachments.map((a) => a.name) }
                : {}),
            },
          },
        ],
      });

      setContent("");
      setAttachments([]);
      onReload();
    } finally {
      setBusy(false);
    }
  };

  const startEdit = (src: Source) => {
    setEditingId(src.id);
    setEditTitle(src.title);
    setEditUrl(src.url ?? "");
    setEditContent(src.content ?? "");
  };

  const saveEdit = async (src: Source) => {
    setSavingEdit(true);
    try {
      const nextTitle = editTitle.trim() || src.title;
      const nextUrl = editUrl.trim();
      await upsertRecord(
        PLAYBOOK,
        "sources",
        {
          ...src,
          title: nextTitle,
          content: editContent,
          ...(nextUrl ? { url: nextUrl } : { url: undefined }),
        },
        src.id,
      );
      setEditingId(null);
      onReload();
    } finally {
      setSavingEdit(false);
    }
  };

  const handleRemove = async (id: string) => {
    setRemovingId(id);
    try {
      await deleteRecord(PLAYBOOK, "sources", id);
      if (editingId === id) setEditingId(null);
      onReload();
    } finally {
      setRemovingId(null);
    }
  };

  const kinds = Array.from(new Set(list.map((s) => s.kind)));
  const q = search.trim().toLowerCase();
  const filtered = list.filter((src) => {
    if (kindFilter !== "all" && src.kind !== kindFilter) return false;
    if (q) {
      const hay =
        `${src.title} ${src.content} ${src.url ?? ""} ${src.kind}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return (
    <div
      className="at-surface mx-auto max-w-4xl space-y-5 border p-5"
      data-atelier-component="sources-view"
    >
      <div>
        <h2 className="text-sm font-semibold">Sources ({list.length})</h2>
        <p className="at-text-muted mt-0.5 text-xs">
          Add a note, a link, or a file as evidence. An agent reads it and uses
          it for the pages in Discover.
        </p>
      </div>

      {!readOnly && (
        <section
          aria-label="Add a source"
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          className="at-subtle border p-3 transition"
          style={
            isDragging
              ? {
                  borderColor: "var(--accent-bg)",
                  backgroundColor: "var(--accent-subtle)",
                }
              : undefined
          }
        >
          <textarea
            rows={4}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            onPaste={(e) => {
              if (e.clipboardData.files.length > 0) {
                void readFiles(e.clipboardData.files);
              }
            }}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                void handleSend();
              }
            }}
            placeholder="Write a note, or paste a link, an image, or a file"
            className="w-full resize-y bg-transparent text-sm focus:outline-none"
          />

          {attachments.length > 0 && (
            <div className="at-border-subtle mt-2 flex flex-wrap gap-2 border-t pt-2">
              {attachments.map((att) => (
                <div
                  key={att.id}
                  className="at-surface relative flex items-center gap-2 border p-1.5 pr-7 text-xs"
                >
                  {att.mimeType.startsWith("image/") ? (
                    <img
                      src={att.dataUrl}
                      alt={att.name}
                      className="h-10 w-10 object-cover"
                    />
                  ) : (
                    <FileText className="at-text-muted h-5 w-5" />
                  )}
                  <div className="max-w-36 truncate">
                    <div className="truncate font-medium">{att.name}</div>
                    <div className="at-text-muted text-[10px]">
                      {Math.max(1, Math.round(att.size / 1024))} KB
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setAttachments((prev) =>
                        prev.filter((a) => a.id !== att.id),
                      )
                    }
                    aria-label={`Remove ${att.name}`}
                    className="at-text-muted absolute top-1 right-1 p-0.5 hover:opacity-75"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <div className="at-border-subtle mt-2 flex items-center justify-between border-t pt-2">
            <div className="flex items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept="image/*,.pdf,.md,.txt,.json,.yaml,.yml,.csv"
                onChange={handleFileChange}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="at-btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium"
              >
                <Paperclip className="h-3.5 w-3.5" />
                Attach files or images
              </button>
              <span className="at-text-muted hidden text-[11px] sm:inline">
                or drop or paste them here. ⌘↵ sends.
              </span>
            </div>

            <div className="flex items-center gap-2">
              <AgentChoice
                compact
                snapshot={snapshot}
                value={agent}
                onChange={setAgent}
                auto={{ action: "fetch-source" }}
              />
              <button
                type="button"
                disabled={busy || (!content.trim() && attachments.length === 0)}
                onClick={() => void handleSend()}
                className="at-btn-primary inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold disabled:opacity-40"
              >
                <Send className="h-3.5 w-3.5" />
                Send to an agent
              </button>
            </div>
          </div>
        </section>
      )}

      {list.length > 0 && (
        <div className="at-border-subtle space-y-3 border-t pt-4">
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={`Search ${list.length} sources…`}
              className="at-input min-w-44 flex-1 px-2.5 py-1.5 text-xs"
            />
            {kinds.length > 1 && (
              <select
                aria-label="Filter sources by kind"
                value={kindFilter}
                onChange={(e) => setKindFilter(e.target.value)}
                className="at-input px-2 py-1.5 font-mono text-xs uppercase"
              >
                <option value="all">All kinds ({list.length})</option>
                {kinds.map((k) => (
                  <option key={k} value={k}>
                    {k}
                  </option>
                ))}
              </select>
            )}
          </div>

          {filtered.length === 0 ? (
            <p className="at-text-muted text-xs">No matching sources.</p>
          ) : (
            <ul className="space-y-3">
              {filtered.map((src) => {
                const isEditing = editingId === src.id;
                return (
                  <li
                    key={src.id}
                    id={`source-${src.id}`}
                    data-atelier-artifact={recordArtifactId("sources", src.id)}
                    className="at-subtle scroll-mt-20 border p-3.5 text-xs"
                  >
                    {isEditing ? (
                      <div className="space-y-2.5">
                        <input
                          type="text"
                          value={editTitle}
                          onChange={(e) => setEditTitle(e.target.value)}
                          placeholder="Source title"
                          className="at-input w-full px-2.5 py-1.5 text-xs font-semibold"
                        />
                        <input
                          type="url"
                          value={editUrl}
                          onChange={(e) => setEditUrl(e.target.value)}
                          placeholder="URL (optional)"
                          className="at-input w-full px-2.5 py-1.5 text-xs"
                        />
                        <textarea
                          rows={6}
                          value={editContent}
                          onChange={(e) => setEditContent(e.target.value)}
                          placeholder="Text in Markdown"
                          className="at-input w-full p-2.5 font-mono text-xs leading-relaxed"
                        />
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            className="at-btn-secondary px-2.5 py-1 text-xs"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={savingEdit}
                            onClick={() => void saveEdit(src)}
                            className="at-btn-primary inline-flex items-center gap-1 px-3 py-1 text-xs font-semibold disabled:opacity-40"
                          >
                            <Save className="h-3 w-3" />
                            Save
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-[13px] font-semibold">
                            {src.title}
                          </span>
                          <div className="flex shrink-0 items-center gap-1.5">
                            <span className="at-surface at-text-support border px-2 py-0.5 font-mono text-[10px] font-medium uppercase">
                              {src.kind}
                            </span>
                            {!readOnly && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => startEdit(src)}
                                  title={`Edit "${src.title}"`}
                                  aria-label={`Edit source ${src.title}`}
                                  className="at-btn-secondary inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-medium"
                                >
                                  <Pencil className="h-3 w-3" />
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  disabled={removingId === src.id}
                                  onClick={() => void handleRemove(src.id)}
                                  title={`Remove "${src.title}"`}
                                  aria-label={`Remove source ${src.title}`}
                                  className="at-btn-secondary inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-medium disabled:opacity-40"
                                  style={{ color: "var(--danger-text)" }}
                                >
                                  <Trash2 className="h-3 w-3" />
                                </button>
                              </>
                            )}
                          </div>
                        </div>
                        {src.url && (
                          <a
                            href={src.url}
                            target="_blank"
                            rel="noreferrer"
                            className="mt-1 inline-flex items-center gap-1 hover:underline"
                            style={{ color: "var(--accent-text)" }}
                          >
                            <Link2 className="h-3 w-3" />
                            {src.url}
                          </a>
                        )}
                        {src.content && (
                          <div
                            data-atelier-component="source-content"
                            className="at-text-support mt-2 text-xs leading-relaxed"
                          >
                            <MarkdownViewer
                              content={src.content}
                              onNavigatePage={onNavigatePage}
                            />
                          </div>
                        )}
                        {src.attachments && src.attachments.length > 0 && (
                          <div className="mt-2 flex flex-wrap gap-2">
                            {src.attachments.map((att) =>
                              att.mimeType.startsWith("image/") ? (
                                <a
                                  key={att.id}
                                  href={att.dataUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="at-surface overflow-hidden border"
                                >
                                  <img
                                    src={att.dataUrl}
                                    alt={att.name}
                                    className="h-24 w-32 object-cover"
                                  />
                                </a>
                              ) : (
                                <a
                                  key={att.id}
                                  href={att.dataUrl}
                                  download={att.name}
                                  className="at-btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1"
                                >
                                  <FileText className="at-text-muted h-3.5 w-3.5" />
                                  {att.name}
                                </a>
                              ),
                            )}
                          </div>
                        )}
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

// --- 7. Playbook-Owned Top-Level Views (`playbooks-bring-their-own-views`) ---

const HYPERAGENTIC_VIEWS: PlaybookViewsSpec = {
  initiativeHome: StartPage,

  phaseCover: ({
    phase,
    snapshot,
    pages,
    onOpenPage,
    onNewPage,
    onOpenView,
  }) => {
    const completion = evaluatePhaseCompletion(phase, {
      phase: phase.id,
      pages: snapshot.pages,
      records: snapshot.records,
    });
    const sourcesCount = snapshot.records.sources?.length ?? 0;

    return (
      <div className="mx-auto max-w-4xl space-y-5 pb-8">
        <div className="at-surface border p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="at-text-muted font-mono text-[10px] tracking-wider uppercase">
                Phase
              </div>
              <h2 className="mt-0.5 text-lg font-bold">{phase.label}</h2>
              <p className="at-text-support mt-1.5 text-sm">
                {phase.cover.goal}
              </p>
            </div>
            {!isStaticReadOnlyMode() && (
              <button
                type="button"
                onClick={onNewPage}
                className="at-btn-primary inline-flex shrink-0 items-center gap-1.5 px-3 py-1.5 text-xs font-semibold"
              >
                <Plus className="h-3.5 w-3.5" />
                New page{" "}
              </button>
            )}
          </div>
        </div>

        <div>
          <div className="at-text-muted mb-2 font-mono text-[10px] font-bold tracking-wider uppercase">
            Pages ({pages.length})
          </div>
          {pages.length === 0 ? (
            <div className="at-subtle at-text-muted border border-dashed p-5 text-xs">
              No pages in this phase yet. Choose <strong>New page</strong> to
              start.
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {pages.map((p) => (
                <button
                  key={p.slug}
                  type="button"
                  onClick={() => onOpenPage(p.slug)}
                  className="at-surface cursor-pointer border p-4 text-left hover:opacity-90"
                >
                  <div className="text-sm font-semibold">{p.title}</div>
                  <p className="at-text-support mt-1 text-xs">{p.summary}</p>
                </button>
              ))}
            </div>
          )}
        </div>

        {phase.id === "discover" && (
          <div>
            <div className="at-text-muted mb-2 font-mono text-[10px] font-bold tracking-wider uppercase">
              Records{" "}
            </div>
            <button
              type="button"
              onClick={() => onOpenView("sources")}
              className="at-surface flex w-full max-w-md cursor-pointer items-center justify-between gap-3 border p-4 text-left hover:opacity-90"
            >
              <div>
                <div className="inline-flex items-center gap-1.5 text-sm font-semibold">
                  <Inbox className="h-4 w-4 opacity-80" />
                  Sources{" "}
                </div>
                <p className="at-text-muted mt-1 text-xs">
                  {sourcesCount} source{sourcesCount === 1 ? "" : "s"}. Add
                  notes, links, and files as evidence.
                </p>
              </div>
              <ArrowRight className="at-text-muted h-4 w-4 shrink-0" />
            </button>
          </div>
        )}

        <div className="at-surface border p-5">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="at-text-muted font-mono text-[10px] font-bold tracking-wider uppercase">
              Completion criteria
            </span>
            <span className="font-mono font-semibold">
              {completion.metCount}/{completion.totalCount} (
              {completion.percent}%)
            </span>
          </div>
          <div className="at-subtle mt-2 h-1.5 w-full overflow-hidden">
            <div
              className="h-full transition-all"
              style={{
                width: `${completion.percent}%`,
                backgroundColor:
                  completion.percent === 100
                    ? "var(--positive-text)"
                    : "var(--accent-bg)",
              }}
            />
          </div>
          <div className="mt-4 space-y-2">
            {completion.criteria.map((c) => (
              <div
                key={c.id}
                className="at-subtle flex items-center justify-between gap-2 border px-3 py-2 text-xs"
              >
                <span className="inline-flex items-center gap-2">
                  {c.met ? (
                    <CheckCircle2
                      className="h-3.5 w-3.5"
                      style={{ color: "var(--positive-text)" }}
                    />
                  ) : (
                    <Circle className="at-text-muted h-3.5 w-3.5" />
                  )}
                  {c.label}
                </span>
                <span className="at-text-muted font-mono text-[10px]">
                  {c.detail}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  },

  impactView: AtelierImpactView,
  impactBadge,

  iterationExtras: IterationChains,
  iterationRecords: savedRecordsOf,

  iterationPhaseExtras: ({
    iteration,
    phaseId,
    records,
    allPages,
    hoveredKey,
    hoveredPage,
    onHover,
  }) => {
    // The chains of the iteration already show their own steps and decisions.
    const { chains = [] } = artifactsOf(iteration);
    if (phaseId === "plan") {
      const inChains = new Set(
        chains.flatMap((c) => c.steps.map((s) => s.title)),
      );
      const { executedStepTitles: all = [] } = (iteration.artifacts ?? {}) as {
        readonly executedStepTitles?: readonly string[];
      };
      const executedStepTitles = all.filter((title) => !inChains.has(title));
      if (executedStepTitles.length === 0) return null;
      return (
        <div
          data-atelier-component="archive-steps"
          className="at-subtle border p-3 text-xs"
        >
          <div className="at-text-muted font-semibold">
            Finished steps ({executedStepTitles.length})
          </div>
          <ol className="mt-1 list-decimal space-y-0.5 pl-5">
            {executedStepTitles.map((title) => (
              <li key={title}>{title}</li>
            ))}
          </ol>
        </div>
      );
    }
    if (phaseId !== "discuss") return null;
    const decidedInChains = new Set(
      chains.flatMap((c) => c.decisions.map((d) => d.id)),
    );
    const decIds = (iteration.collections?.decisions ?? []).filter(
      (id) => !decidedInChains.has(id),
    );
    if (decIds.length === 0) return null;
    const recById = new Map((records.decisions ?? []).map((r) => [r.id, r]));
    const resolvedRecords = decIds
      .map((id) => recById.get(id))
      .filter((r): r is CollectionRecord => Boolean(r));
    if (resolvedRecords.length === 0) return null;

    const resolved = resolvedRecords
      .map((rec) => ({ rec, d: rec.data as unknown as Decision }))
      .sort((a, b) => {
        if (a.d.reversalCost !== b.d.reversalCost) {
          return a.d.reversalCost === "one-way" ? -1 : 1;
        }
        return a.d.id.localeCompare(b.d.id);
      });

    // Compute per-decision connected archived pages & sibling decisions
    const idSet = new Set(resolved.map((x) => x.d.id));
    const linkedPagesByDec = new Map<string, readonly string[]>();
    const linkedDecsByDec = new Map<string, Set<string>>();
    const normalizeDecRef = (ref: string): string => {
      if (ref.startsWith("decision:")) return ref.slice(9);
      if (ref.startsWith("decisions:")) return ref.slice(10);
      return ref;
    };

    for (const { rec, d } of resolved) {
      const slugs = allPages
        .filter((p) => selectRelevantCollectionRecords([rec], [p]).length > 0)
        .map((p) => p.slug);
      linkedPagesByDec.set(d.id, slugs);
      for (const dep of d.dependsOn ?? []) {
        const targetId = normalizeDecRef(dep);
        if (!idSet.has(targetId) || targetId === d.id) continue;
        let aSet = linkedDecsByDec.get(d.id);
        if (!aSet) {
          aSet = new Set();
          linkedDecsByDec.set(d.id, aSet);
        }
        let bSet = linkedDecsByDec.get(targetId);
        if (!bSet) {
          bSet = new Set();
          linkedDecsByDec.set(targetId, bSet);
        }
        aSet.add(targetId);
        bSet.add(d.id);
      }
    }

    const hoveredDecId = hoveredKey?.startsWith("decision:")
      ? hoveredKey.slice(9)
      : null;
    const relevantToHoveredPage = hoveredPage
      ? new Set(
          selectRelevantCollectionRecords(resolvedRecords, [hoveredPage]).map(
            (r) => r.id,
          ),
        )
      : new Set<string>();
    const connectedDecs = hoveredDecId
      ? (linkedDecsByDec.get(hoveredDecId) ?? new Set<string>())
      : relevantToHoveredPage;

    return (
      <div className="space-y-2">
        <div className="at-text-muted inline-flex items-center gap-1 font-mono text-[10px] font-semibold uppercase">
          <Scale className="h-3 w-3" />
          Decisions ({resolved.length})
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          {resolved.map(({ d }) => {
            const pageSlugs = linkedPagesByDec.get(d.id) ?? [];
            const decCount = linkedDecsByDec.get(d.id)?.size ?? 0;
            const totalLinks = pageSlugs.length + decCount;
            const isSelected = hoveredDecId === d.id;
            const isConnected = connectedDecs.has(d.id);

            return (
              <article
                key={d.id}
                data-atelier-component="archive-decision-card"
                onMouseEnter={() => onHover(`decision:${d.id}`, pageSlugs)}
                onMouseLeave={() => onHover(null)}
                className="at-subtle flex flex-col justify-between border p-2.5 text-xs transition"
                style={
                  isSelected
                    ? {
                        borderColor: "var(--accent-bg)",
                        backgroundColor: "var(--accent-subtle)",
                        boxShadow: "0 0 0 1px var(--accent-bg)",
                      }
                    : isConnected
                      ? {
                          borderColor: "var(--positive-border)",
                          backgroundColor: "var(--positive-subtle)",
                        }
                      : undefined
                }
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="font-semibold">{d.title}</div>
                    {d.reversalCost === "one-way" && (
                      <span
                        className="shrink-0 border px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase"
                        style={{
                          backgroundColor: "var(--warn-subtle)",
                          borderColor: "var(--warn-border)",
                          color: "var(--warn-text)",
                        }}
                      >
                        One-way door
                      </span>
                    )}
                  </div>
                  <p className="at-text-support mt-0.5 text-[11px]">
                    {d.verdict}
                  </p>
                </div>
                {totalLinks > 0 && (
                  <div className="at-text-muted mt-1.5 flex items-center justify-end font-mono text-[10px]">
                    <span className="inline-flex items-center gap-0.5">
                      <Link2 className="h-2.5 w-2.5" />
                      {totalLinks}
                    </span>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      </div>
    );
  },

  pagesWaitingForUser: (snapshot) => pagesWithOpenQuestions(snapshot.records),

  sectionMarks: grillingSectionMarks,

  pageStatus: (props) => (
    <>
      <ChainStrip page={props.page} snapshot={props.snapshot} />
      <GrillingStatus {...props} />
    </>
  ),

  contextActions: ({ scope, snapshot, onReload, openDialog }) => {
    if (scope.kind === "phase") {
      const pbPhase = snapshot.playbook.phases.find(
        (p) => p.id === scope.phase,
      );
      const phaseLabel = pbPhase?.label ?? scope.label;
      return [
        {
          id: "grill-phase",
          label: `Grill "${scope.label}"`,
          icon: <Flame className="h-3.5 w-3.5 shrink-0 text-orange-500" />,
          onSelect: () =>
            openDialog((close) => (
              <GrillPhaseDialog
                phase={scope.phase}
                label={phaseLabel}
                snapshot={snapshot}
                onClose={close}
                onStarted={onReload}
              />
            )),
        },
      ];
    }
    const { page } = scope;
    return [
      {
        id: "grill-page",
        label: `Grill "${page.title}"`,
        icon: <Flame className="h-3.5 w-3.5 shrink-0 text-orange-500" />,
        onSelect: () =>
          openDialog((close) => (
            <GrillDialog
              page={page}
              snapshot={snapshot}
              onClose={close}
              onStarted={onReload}
            />
          )),
      },
    ];
  },

  formatSignalLabel: (sig) => {
    // Name what is being worked on now, not what is already finished.
    const first = sig.tasks.find((t) => t.status === "running") ?? sig.tasks[0];
    if (!first) return null;
    const targetLabel = first.target?.label ? ` · ${first.target.label}` : "";
    switch (first.action) {
      case "grill":
        return `Grilling${targetLabel}`;
      case "fetch-source":
        return `Reading a source${targetLabel}`;
      case "answer-question":
        return `Working with your answer${targetLabel}`;
      case "execute-plan":
        return `Executing plan${targetLabel}`;
      case CHECK_MEASURES_ACTION:
        return `Checking measures${targetLabel}`;
      case "fix-machinery":
        return `Fixing how agents work${targetLabel}`;
      default:
        return null;
    }
  },
};

export const HYPERAGENTIC_CLIENT: PlaybookClient = {
  blocks: {
    "phase-questions": PhaseQuestionsBlock,
    "grilling-tree": GrillingTreeBlock,
    "executable-plan-spec": ExecutablePlanBlock,
    "codebase-explorer": () => (
      <div className="at-subtle border p-3 text-xs">
        This block has no content yet.
      </div>
    ),
    "decisions-ledger": (props) => (
      <CollectionLinkStrip
        label="Decisions"
        collection="decisions"
        viewId="decisions"
        snapshot={props.snapshot}
        onNavigateView={props.onNavigateView}
      />
    ),
    "source-list": (props) => (
      <CollectionLinkStrip
        label="Sources"
        collection="sources"
        viewId="sources"
        snapshot={props.snapshot}
        onNavigateView={props.onNavigateView}
      />
    ),
    "diagrams-canvas": (props) => (
      <CollectionLinkStrip
        label="Diagrams"
        collection="diagrams"
        viewId="diagrams"
        snapshot={props.snapshot}
        onNavigateView={props.onNavigateView}
      />
    ),
    "glossary-table": (props) => (
      <CollectionLinkStrip
        label="Glossary"
        collection="glossary"
        viewId="glossary"
        snapshot={props.snapshot}
        onNavigateView={props.onNavigateView}
      />
    ),
  },
  placeholders: {
    question: QuestionPlaceholder,
    diagram: ({
      id,
      snapshot,
      comments,
      onSelectTarget,
      onNavigatePage,
    }: PlaceholderRenderProps) => {
      const rec = (snapshot?.records.diagrams ?? []).find((r) => r.id === id);
      if (!rec) {
        return (
          <div className="at-subtle at-text-muted border px-3 py-2 font-mono text-xs">
            This diagram is not there: <code>{id}</code>
          </div>
        );
      }
      return (
        <HyperagenticDiagramView
          diagram={rec.data as unknown as Diagram}
          comments={comments ?? snapshot?.comments ?? []}
          onSelectTarget={onSelectTarget}
          {...(onNavigatePage ? { onNavigatePage } : {})}
        />
      );
    },
  },
  sidebarViews: HYPERAGENTIC_SIDEBAR_VIEWS,
  views: HYPERAGENTIC_VIEWS,
};

// Re-export emitSignal reference so unused import warning never trips if extended
void emitSignal;
