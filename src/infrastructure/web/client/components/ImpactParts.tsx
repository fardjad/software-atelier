import {
  Activity,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Clock,
  Plus,
  Save,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { useState } from "react";
import type {
  EvaluatedImpact,
  EvaluatedMeasure,
  ImpactOutcome,
  MeasureStatus,
  Playbook,
  RecordedMeasure,
} from "../../../../model/index.ts";
import { type ClientSnapshot, emitSignal, saveImpact } from "../api.ts";
import { useWarnBeforeLeaving } from "../drafts.ts";
import { WithAgentChoice } from "./AgentChoice.tsx";

/** One number in a row of `ImpactTiles`. */
export interface ImpactTile {
  readonly label: string;
  readonly value: string;
  readonly detail: string;
}

export interface MeasureHint {
  readonly dataSource?: string;
  readonly extractionTool?: string;
}

const OUTCOMES: Record<
  ImpactOutcome,
  {
    readonly label: string;
    readonly bg: string;
    readonly border: string;
    readonly fg: string;
  }
> = {
  validated: {
    label: "It Worked",
    bg: "var(--positive-subtle)",
    border: "var(--positive-text)",
    fg: "var(--positive-text)",
  },
  partial: {
    label: "Partly Worked",
    bg: "var(--warn-subtle)",
    border: "var(--warn-border)",
    fg: "var(--warn-text)",
  },
  "not-validated": {
    label: "It Did Not Work",
    bg: "var(--danger-subtle)",
    border: "var(--danger-text)",
    fg: "var(--danger-text)",
  },
  "insufficient-data": {
    label: "Not Enough Results Yet",
    bg: "var(--bg-subtle)",
    border: "var(--border-default)",
    fg: "var(--text-support)",
  },
};

const STATUS_BADGE: Record<
  MeasureStatus,
  {
    readonly label: string;
    readonly bg: string;
    readonly fg: string;
    readonly border: string;
  }
> = {
  met: {
    label: "Met",
    bg: "var(--positive-subtle)",
    fg: "var(--positive-text)",
    border: "var(--positive-text)",
  },
  "at-risk": {
    label: "At risk",
    bg: "var(--warn-subtle)",
    fg: "var(--warn-text)",
    border: "var(--warn-border)",
  },
  missed: {
    label: "Missed",
    bg: "var(--danger-subtle)",
    fg: "var(--danger-text)",
    border: "var(--danger-text)",
  },
  pending: {
    label: "Pending",
    bg: "var(--bg-subtle)",
    fg: "var(--text-muted)",
    border: "var(--border-subtle)",
  },
};

function formatMs(ms: number | null): string {
  if (ms === null) return "—";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

/** How many of the measures that have a result were met. */
export function MeasureScore({
  met,
  evaluated,
}: {
  readonly met: number;
  readonly evaluated: number;
}) {
  const pct = evaluated === 0 ? 0 : Math.round((met / evaluated) * 100);
  const r = 38;
  const circ = 2 * Math.PI * r;
  const dash = (pct / 100) * circ;
  const stroke =
    evaluated === 0
      ? "var(--border-default)"
      : pct >= 85
        ? "var(--positive-text)"
        : pct >= 40
          ? "var(--warn-text)"
          : "var(--danger-text)";

  return (
    <svg
      width="96"
      height="96"
      viewBox="0 0 96 96"
      className="shrink-0"
      role="img"
      aria-label={`Score ${pct}%`}
    >
      <circle
        cx="48"
        cy="48"
        r={r}
        fill="none"
        stroke="var(--border-subtle)"
        strokeWidth="6"
      />
      <circle
        cx="48"
        cy="48"
        r={r}
        fill="none"
        stroke={stroke}
        strokeWidth="6"
        strokeDasharray={`${dash} ${circ - dash}`}
        transform="rotate(-90 48 48)"
      />
      <text
        x="48"
        y="46"
        textAnchor="middle"
        fontSize="18"
        fontWeight="700"
        fill="var(--text-default)"
      >
        {evaluated === 0 ? "—" : `${pct}%`}
      </text>
      <text
        x="48"
        y="61"
        textAnchor="middle"
        fontSize="11"
        fill="var(--text-muted)"
      >
        {met} of {evaluated} met
      </text>
    </svg>
  );
}

/** In which phases the user commented, by how much a mistake there costs. */
export function PhaseCommentsChart({
  report,
  playbook,
}: {
  readonly report: EvaluatedImpact;
  readonly playbook: Playbook;
}) {
  const { commentsByPhase, humanCommentsTotal, highLeverageSharePercent } =
    report.numbers;
  const maxCount = Math.max(1, ...commentsByPhase.map((b) => b.comments));
  const phaseMap = new Map(playbook.phases.map((p) => [p.id, p]));
  const highLeverageSet = new Set(playbook.highLeveragePhases ?? []);

  return (
    <div className="at-surface border p-6">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <BarChart3
            className="h-4 w-4"
            style={{ color: "var(--accent-text)" }}
          />
          Where Feedback Landed
        </h3>
        <span className="at-text-muted text-xs">
          {highLeverageSharePercent === null
            ? "No comments yet"
            : `${highLeverageSharePercent}% upstream`}
        </span>
      </div>
      <p className="at-text-muted mt-1 text-xs leading-relaxed">
        Comments in high-leverage upstream phases catch design issues while they
        are still cheap to fix.
      </p>

      <div className="mt-5 space-y-3.5">
        {commentsByPhase.map((bucket) => {
          const isHighLeverage = highLeverageSet.has(bucket.phase);
          const label =
            phaseMap.get(bucket.phase)?.shortLabel ??
            phaseMap.get(bucket.phase)?.label ??
            bucket.phase;
          const widthPct =
            humanCommentsTotal === 0
              ? 0
              : Math.round((bucket.comments / maxCount) * 100);
          return (
            <div key={bucket.phase} className="space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span
                  className="font-medium"
                  style={{ color: "var(--text-default)" }}
                >
                  {label}
                  {isHighLeverage && (
                    <span
                      className="ml-2 text-[10px] font-medium"
                      style={{ color: "var(--accent-text)" }}
                    >
                      upstream
                    </span>
                  )}
                </span>
                <span className="at-text-muted tabular-nums">
                  {bucket.comments} ({bucket.sharePercent}%)
                </span>
              </div>
              <div className="at-subtle h-2 w-full overflow-hidden">
                <div
                  className="h-full transition-all"
                  style={{
                    width: `${widthPct}%`,
                    backgroundColor: isHighLeverage
                      ? "var(--accent-bg)"
                      : "var(--text-muted)",
                    opacity: bucket.comments === 0 ? 0 : 0.85,
                  }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** How long signals waited until an agent took them. */
export function ClaimTimeChart({
  report,
}: {
  readonly report: EvaluatedImpact;
}) {
  const points = report.numbers.signalLatencies.slice(-12);
  const targetMs = 5000;
  const maxMs = Math.max(targetMs, ...points.map((p) => p.timeToClaimMs), 1000);
  const chartW = 420;
  const chartH = 148;
  const padL = 36;
  const padR = 12;
  const padT = 18;
  const padB = 24;
  const plotW = chartW - padL - padR;
  const plotH = chartH - padT - padB;
  const targetY = padT + plotH * (1 - targetMs / maxMs);

  return (
    <div className="at-surface border p-6">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <Clock className="h-4 w-4" style={{ color: "var(--accent-text)" }} />
          Signal Response Speed
        </h3>
        <span className="at-text-muted text-xs tabular-nums">
          median {formatMs(report.numbers.medianTimeToClaimMs)} · p90{" "}
          {formatMs(report.numbers.p90TimeToClaimMs)}
        </span>
      </div>
      <p className="at-text-muted mt-1 text-xs leading-relaxed">
        How quickly the listening agent picked up each signal from the UI
        (dashed line = 5 s target).
      </p>

      {points.length === 0 ? (
        <div className="at-subtle at-text-muted mt-5 border border-dashed p-8 text-center text-xs">
          No workspace signals recorded yet.
        </div>
      ) : (
        <svg
          viewBox={`0 0 ${chartW} ${chartH}`}
          className="mt-4 w-full"
          role="img"
          aria-label="How long each signal waited for an agent"
        >
          <line
            x1={padL}
            y1={padT + plotH}
            x2={chartW - padR}
            y2={padT + plotH}
            stroke="var(--border-default)"
            strokeWidth="1"
          />
          <line
            x1={padL}
            y1={targetY}
            x2={chartW - padR}
            y2={targetY}
            stroke="var(--positive-text)"
            strokeWidth="1"
            strokeDasharray="4 4"
            opacity="0.7"
          />
          <text
            x={padL - 6}
            y={targetY + 3}
            textAnchor="end"
            fontSize="10"
            fill="var(--positive-text)"
          >
            5s
          </text>
          <text
            x={padL - 6}
            y={padT + plotH + 3}
            textAnchor="end"
            fontSize="10"
            fill="var(--text-muted)"
          >
            0
          </text>

          {points.map((pt, idx) => {
            const slotW = plotW / points.length;
            const barW = Math.max(10, Math.min(22, slotW - 8));
            const barH = Math.max(4, (pt.timeToClaimMs / maxMs) * plotH);
            const x = padL + idx * slotW + (slotW - barW) / 2;
            const y = padT + plotH - barH;
            const underTarget = pt.timeToClaimMs < targetMs;
            return (
              <g key={pt.id}>
                <rect
                  x={x}
                  y={y}
                  width={barW}
                  height={barH}
                  fill={
                    underTarget ? "var(--positive-text)" : "var(--warn-text)"
                  }
                  opacity="0.82"
                >
                  <title>{`${pt.id}: ${formatMs(pt.timeToClaimMs)} until an agent took it${
                    pt.turnaroundMs !== null
                      ? ` · ${formatMs(pt.turnaroundMs)} total`
                      : ""
                  }`}</title>
                </rect>
                <text
                  x={x + barW / 2}
                  y={y - 5}
                  textAnchor="middle"
                  fontSize="9"
                  fill="var(--text-muted)"
                >
                  {pt.timeToClaimMs < 1000
                    ? `${pt.timeToClaimMs}`
                    : `${(pt.timeToClaimMs / 1000).toFixed(1)}s`}
                </text>
                <text
                  x={x + barW / 2}
                  y={chartH - 6}
                  textAnchor="middle"
                  fontSize="9"
                  fill="var(--text-muted)"
                >
                  #{idx + 1}
                </text>
              </g>
            );
          })}
        </svg>
      )}
    </div>
  );
}

/** What the measures say about the initiative as a whole. */
export function OutcomeBadge({ outcome }: { readonly outcome: ImpactOutcome }) {
  const meta = OUTCOMES[outcome];
  return (
    <span
      className="inline-flex items-center gap-1.5 border px-2.5 py-0.5 text-xs font-semibold"
      style={{
        backgroundColor: meta.bg,
        borderColor: meta.border,
        color: meta.fg,
      }}
    >
      {outcome === "validated" ? (
        <CheckCircle2 className="h-3.5 w-3.5" />
      ) : outcome === "not-validated" || outcome === "partial" ? (
        <AlertTriangle className="h-3.5 w-3.5" />
      ) : (
        <Activity className="h-3.5 w-3.5" />
      )}
      {meta.label}
    </span>
  );
}

/** Asks an agent to find out the results of the measures. */
export function CheckMeasuresButton({
  snapshot,
}: {
  readonly snapshot: ClientSnapshot;
}) {
  return (
    <WithAgentChoice snapshot={snapshot} auto={{ action: "check-measures" }}>
      {(choice) => (
        <button
          type="button"
          onClick={() =>
            void emitSignal({
              signalTarget: "workspace",
              tasks: [
                {
                  action: "check-measures",
                  ...choice,
                  target: {
                    kind: "page",
                    id: "impact",
                    label: "Atelier Impact",
                  },
                  message:
                    "Find out the result of each measure of the initiative, and save it with `atelier impact save`.",
                },
              ],
            })
          }
          className="at-btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold"
        >
          <Sparkles className="h-3.5 w-3.5" />
          Check Measures with Agent
        </button>
      )}
    </WithAgentChoice>
  );
}

export function MeasureList({
  measures,
  hints,
}: {
  readonly measures: readonly EvaluatedMeasure[];
  /** What is known about a measure besides its result, by its id. */
  readonly hints?: ReadonlyMap<string, MeasureHint> | undefined;
}) {
  return (
    <div className="at-border-subtle divide-y">
      {measures.map((m) => {
        const badge = STATUS_BADGE[m.status];
        const hint = hints?.get(m.id);
        const dataSource = m.dataSource ?? hint?.dataSource;
        const extractionTool = m.extractionTool ?? hint?.extractionTool;
        return (
          <div
            key={m.id}
            className="at-border-subtle py-4 first:pt-0 last:pb-0"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span
                className="text-sm font-medium"
                style={{ color: "var(--text-default)" }}
              >
                {m.name}
              </span>
              <span
                className="border px-2 py-0.5 text-[11px] font-semibold"
                style={{
                  backgroundColor: badge.bg,
                  color: badge.fg,
                  borderColor: badge.border,
                }}
              >
                {badge.label}
              </span>
            </div>
            <div className="mt-1.5 flex flex-wrap gap-x-6 gap-y-1 text-xs">
              {m.baseline && (
                <span className="at-text-muted">
                  Baseline:{" "}
                  <span className="at-text-support">{m.baseline}</span>
                </span>
              )}
              <span className="at-text-muted">
                Target: <span className="at-text-support">{m.target}</span>
              </span>
              <span className="at-text-muted">
                Observed:{" "}
                <span
                  className="font-medium"
                  style={{ color: "var(--text-default)" }}
                >
                  {m.observed || "—"}
                </span>
              </span>
              {m.timeframe && (
                <span className="at-text-muted">
                  Window: <span className="at-text-support">{m.timeframe}</span>
                </span>
              )}
            </div>
            {(dataSource || extractionTool) && (
              <div className="at-text-muted mt-1.5 flex flex-wrap gap-x-5 gap-y-1 font-mono text-[11px]">
                {dataSource && <span>Source: {dataSource}</span>}
                {extractionTool && <span>Extract: {extractionTool}</span>}
              </div>
            )}
            {m.evidence && (
              <div className="at-text-muted mt-1 text-[11px]">{m.evidence}</div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** Changes the measures that the user or an agent entered, and the outcome. */
export function MeasureEditor({
  report,
  onSaved,
  onClose,
}: {
  readonly report: EvaluatedImpact;
  readonly onSaved: () => void;
  readonly onClose: () => void;
}) {
  useWarnBeforeLeaving(true);
  const [summary, setSummary] = useState(report.summary);
  const [ownOutcome, setOwnOutcome] = useState<ImpactOutcome | "auto">(
    report.outcomeOverridden ? report.outcome : "auto",
  );
  const [draftMeasures, setDraftMeasures] = useState<RecordedMeasure[]>(() =>
    report.measures
      .filter((m) => m.source !== "calculated")
      .map((m) => ({
        id: m.id,
        name: m.name,
        target: m.target,
        observed: m.observed,
        status: m.status,
        ...(m.baseline ? { baseline: m.baseline } : {}),
        ...(m.timeframe ? { timeframe: m.timeframe } : {}),
        ...(m.dataSource ? { dataSource: m.dataSource } : {}),
        ...(m.extractionTool ? { extractionTool: m.extractionTool } : {}),
        ...(m.evidence ? { evidence: m.evidence } : {}),
        ...(m.numericValue !== undefined
          ? { numericValue: m.numericValue }
          : {}),
        ...(m.numericTarget !== undefined
          ? { numericTarget: m.numericTarget }
          : {}),
        ...(m.unit ? { unit: m.unit } : {}),
      })),
  );
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    setSaving(true);
    try {
      await saveImpact({
        summary: summary.trim(),
        outcome: ownOutcome === "auto" ? null : ownOutcome,
        recordedMeasures: draftMeasures.filter(
          (m) => m.name.trim() && m.target.trim(),
        ),
      });
      onSaved();
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const addMeasure = () => {
    setDraftMeasures((prev) => [
      ...prev,
      {
        id: `m-${Date.now().toString(36)}`,
        name: "",
        target: "",
        observed: "",
        status: "pending",
      },
    ]);
  };

  const updateMeasure = (idx: number, patch: Partial<RecordedMeasure>) => {
    setDraftMeasures((prev) =>
      prev.map((m, i) => (i === idx ? { ...m, ...patch } : m)),
    );
  };

  const removeMeasure = (idx: number) => {
    setDraftMeasures((prev) => prev.filter((_, i) => i !== idx));
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={addMeasure}
          className="at-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold"
        >
          <Plus className="h-3.5 w-3.5" />
          Add
        </button>
        <button
          type="button"
          disabled={saving}
          onClick={() => void handleSave()}
          className="at-btn-primary inline-flex items-center gap-1 px-3 py-1 text-xs font-semibold disabled:opacity-50"
        >
          <Save className="h-3.5 w-3.5" />
          {saving ? "Saving…" : "Save"}
        </button>
        <button
          type="button"
          onClick={onClose}
          className="at-btn-secondary inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold"
        >
          <X className="h-3.5 w-3.5" />
          Cancel
        </button>
      </div>
      <div className="mt-5 space-y-4">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <label className="block md:col-span-2">
            <span className="at-text-muted mb-1 block text-xs font-medium">
              Summary
            </span>
            <textarea
              rows={3}
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder="What worked, and what did not?"
              className="at-input w-full p-2.5 text-sm leading-relaxed"
            />
          </label>
          <label className="block">
            <span className="at-text-muted mb-1 block text-xs font-medium">
              Outcome
            </span>
            <select
              value={ownOutcome}
              onChange={(e) =>
                setOwnOutcome(e.target.value as ImpactOutcome | "auto")
              }
              className="at-input w-full px-2.5 py-2 text-xs"
            >
              <option value="auto">From the measures</option>
              <option value="validated">It Worked</option>
              <option value="partial">Partly Worked</option>
              <option value="not-validated">It Did Not Work</option>
              <option value="insufficient-data">Not Enough Results Yet</option>
            </select>
          </label>
        </div>

        <div className="space-y-3">
          {draftMeasures.map((m, idx) => (
            <div
              key={m.id}
              className="at-subtle grid grid-cols-1 gap-2.5 border p-3.5 md:grid-cols-12"
            >
              <input
                value={m.name}
                onChange={(e) => updateMeasure(idx, { name: e.target.value })}
                placeholder="Measure name"
                className="at-input px-2.5 py-1.5 text-xs md:col-span-4"
              />
              <input
                value={m.target}
                onChange={(e) => updateMeasure(idx, { target: e.target.value })}
                placeholder="Target"
                className="at-input px-2.5 py-1.5 text-xs md:col-span-3"
              />
              <input
                value={m.observed}
                onChange={(e) =>
                  updateMeasure(idx, { observed: e.target.value })
                }
                placeholder="Result"
                className="at-input px-2.5 py-1.5 text-xs md:col-span-3"
              />
              <select
                value={m.status}
                onChange={(e) =>
                  updateMeasure(idx, {
                    status: e.target.value as MeasureStatus,
                  })
                }
                className="at-input px-2 py-1.5 text-xs md:col-span-1"
              >
                <option value="met">Met</option>
                <option value="at-risk">At risk</option>
                <option value="missed">Missed</option>
                <option value="pending">Pending</option>
              </select>
              <button
                type="button"
                onClick={() => removeMeasure(idx)}
                className="at-btn-secondary flex items-center justify-center px-2 py-1.5 text-xs md:col-span-1"
                aria-label="Remove measure"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
              <input
                value={m.evidence ?? ""}
                onChange={(e) =>
                  updateMeasure(idx, { evidence: e.target.value })
                }
                placeholder="Evidence, or a command that checks it (optional)"
                className="at-input px-2.5 py-1.5 text-xs md:col-span-12"
              />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** The numbers that Core knows about every initiative. */
export const impactTilesOf = ({
  numbers,
}: EvaluatedImpact): readonly ImpactTile[] => [
  {
    label: "Early Comments",
    value:
      numbers.highLeverageSharePercent === null
        ? "—"
        : `${numbers.highLeverageSharePercent}%`,
    detail: `${numbers.highLeverageComments} of ${numbers.humanCommentsTotal} comments`,
  },
  {
    label: "Usual Wait",
    value: formatMs(numbers.medianTimeToClaimMs),
    detail: `${numbers.signalLatencies.length} signals measured`,
  },
  {
    label: "Up to Date",
    value: `${numbers.upToDateCount}/${numbers.driftTotal}`,
    detail:
      numbers.driftedCount === 0
        ? "Nothing is drifted"
        : `${numbers.driftedCount} drifted`,
  },
];

export function ImpactTiles({
  tiles,
}: {
  readonly tiles: readonly ImpactTile[];
}) {
  return (
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
      {tiles.map((tile) => (
        <div key={tile.label}>
          <div className="at-text-muted text-xs">{tile.label}</div>
          <div className="mt-1 text-2xl font-bold tabular-nums">
            {tile.value}
          </div>
          <div className="at-text-muted mt-0.5 text-xs">{tile.detail}</div>
        </div>
      ))}
    </div>
  );
}
