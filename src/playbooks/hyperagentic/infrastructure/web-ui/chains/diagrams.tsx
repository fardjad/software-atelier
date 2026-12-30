import { Maximize2, Minimize2, ZoomIn, ZoomOut } from "lucide-react";
import { useState } from "react";
import {
  type BlockRenderProps,
  MarkdownViewer,
  type PlaceholderRenderProps,
  type SidebarViewSpec,
} from "../../../../../client.ts";
import { type Comment, recordArtifactId } from "../../../../../model/index.ts";
import type { Diagram } from "../../../model/chains/index.ts";
import { CollectionLinkStrip } from "../shared/collection-link-strip.tsx";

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

export const diagramsView: SidebarViewSpec = {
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
};

export const DiagramPlaceholder = ({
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
};

export const DiagramsBlock = (props: BlockRenderProps) => (
  <CollectionLinkStrip
    label="Diagrams"
    collection="diagrams"
    viewId="diagrams"
    snapshot={props.snapshot}
    onNavigateView={props.onNavigateView}
  />
);
