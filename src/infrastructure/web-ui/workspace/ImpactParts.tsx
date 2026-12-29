import { BarChart3, Clock } from "lucide-react";
import type { EvaluatedImpact, Playbook } from "../../../model/index.ts";

/** One number in a row of `ImpactTiles`. */
export interface ImpactTile {
  readonly label: string;
  readonly value: string;
  readonly detail: string;
}

function formatMs(ms: number | null): string {
  if (ms === null) return "—";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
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
          Comments in each phase
        </h3>
        <span className="at-text-muted text-xs">
          {highLeverageSharePercent === null
            ? "No comments yet"
            : `${highLeverageSharePercent}% in early phases`}
        </span>
      </div>
      <p className="at-text-muted mt-1 text-xs leading-relaxed">
        Comments in early phases find problems while they are still cheap to
        fix.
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
          How long signals waited
        </h3>
        <span className="at-text-muted text-xs tabular-nums">
          median {formatMs(report.numbers.medianTimeToClaimMs)} · 9 of 10 within{" "}
          {formatMs(report.numbers.p90TimeToClaimMs)}
        </span>
      </div>
      <p className="at-text-muted mt-1 text-xs leading-relaxed">
        The time until an agent took each signal. The dashed line is the target
        of 5 s.
      </p>

      {points.length === 0 ? (
        <div className="at-subtle at-text-muted mt-5 border border-dashed p-8 text-center text-xs">
          No signals yet.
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

/** The numbers that Core knows about every initiative. */
export const impactTilesOf = ({
  numbers,
}: EvaluatedImpact): readonly ImpactTile[] => [
  {
    label: "Early comments",
    value:
      numbers.highLeverageSharePercent === null
        ? "—"
        : `${numbers.highLeverageSharePercent}%`,
    detail: `${numbers.highLeverageComments} of ${numbers.humanCommentsTotal} comments`,
  },
  {
    label: "Usual wait",
    value: formatMs(numbers.medianTimeToClaimMs),
    detail: `${numbers.signalLatencies.length} signals with a claim`,
  },
  {
    label: "Up to date",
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
