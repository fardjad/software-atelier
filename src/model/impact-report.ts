import type { InitiativeDriftReport } from "./dependencies.ts";
import type { Playbook } from "./playbook.ts";
import type { Signal } from "./signals.ts";
import type { Comment, PageDocument, PhaseId } from "./workspace.ts";

export type ImpactVerdict =
  "validated" | "partial" | "not-validated" | "insufficient-data";

export type MeasureStatus = "met" | "at-risk" | "missed" | "pending";

export interface RecordedImpactMeasure {
  readonly id: string;
  readonly metric: string;
  readonly target: string;
  readonly baseline?: string;
  readonly timeframe?: string;
  readonly dataSource?: string;
  readonly extractionTool?: string;
  readonly observed: string;
  readonly status: MeasureStatus;
  readonly evidence?: string;
  readonly numericValue?: number;
  readonly numericTarget?: number;
  readonly unit?: string;
}

/**
 * Core-persisted per-initiative impact document (raw recorded measures + summary).
 * Domain-specific Impact UIs are rendered by each Playbook.
 */
export interface ImpactReportDocument {
  readonly summary: string;
  readonly overallVerdict?: ImpactVerdict;
  readonly recordedMeasures: readonly RecordedImpactMeasure[];
  readonly updatedAt: string;
}

export interface EvaluatedImpactMeasure extends RecordedImpactMeasure {
  readonly source: "auto-telemetry" | "recorded";
}

export interface SignalLatencyPoint {
  readonly id: string;
  readonly createdAt: string;
  readonly pickupMs: number;
  readonly turnaroundMs: number | null;
  readonly status: Signal["status"];
}

export interface PhaseReviewBucket {
  readonly phase: PhaseId;
  readonly comments: number;
  readonly sharePercent: number;
}

/**
 * Methodology-agnostic raw Core telemetry stored & derived from Core primitives
 * (pages, comments, signals, drift). Playbooks enrich this in their own Impact UI.
 */
export interface CoreImpactTelemetry {
  readonly humanCommentsTotal: number;
  readonly highLeverageComments: number;
  readonly highLeverageSharePercent: number | null;
  readonly commentsByPhase: readonly PhaseReviewBucket[];
  readonly workspaceSignalsTotal: number;
  readonly completedSignalsTotal: number;
  readonly medianPickupMs: number | null;
  readonly p90PickupMs: number | null;
  readonly medianTurnaroundMs: number | null;
  readonly signalLatencies: readonly SignalLatencyPoint[];
  readonly driftTotal: number;
  readonly driftFresh: number;
  readonly driftStale: number;
  readonly pagesTotal: number;
}

export interface EvaluatedImpactReport {
  readonly summary: string;
  readonly verdict: ImpactVerdict;
  readonly verdictOverridden: boolean;
  readonly metCount: number;
  readonly evaluatedCount: number;
  readonly totalCount: number;
  readonly measures: readonly EvaluatedImpactMeasure[];
  readonly telemetry: CoreImpactTelemetry;
  readonly updatedAt: string;
}

export interface ImpactEvaluationInput {
  readonly pages: readonly PageDocument[];
  readonly comments: readonly Comment[];
  readonly signals: readonly Signal[];
  readonly drift: InitiativeDriftReport;
  readonly stored: ImpactReportDocument | null;
  readonly playbook?: Playbook;
}

function percentile(sorted: readonly number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.floor((sorted.length - 1) * p)),
  );
  return sorted[idx] ?? null;
}

function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid] ?? null;
  return Math.round(((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2);
}

function formatDurationMs(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

function computeCoreTelemetry(
  input: ImpactEvaluationInput,
): CoreImpactTelemetry {
  const humanWorkspaceComments = input.comments.filter(
    (c) => c.author === "human" && !c.context?.selfDev,
  );

  const orderedPhases: PhaseId[] = [
    ...(input.playbook?.phases ?? [])
      .slice()
      .sort((a, b) => a.order - b.order)
      .map((p) => p.id),
  ];
  const byPhaseCounts = new Map<PhaseId, number>();
  for (const p of orderedPhases) byPhaseCounts.set(p, 0);
  for (const c of humanWorkspaceComments) {
    byPhaseCounts.set(c.phase, (byPhaseCounts.get(c.phase) ?? 0) + 1);
    if (!orderedPhases.includes(c.phase)) orderedPhases.push(c.phase);
  }

  const humanTotal = humanWorkspaceComments.length;
  const commentsByPhase: PhaseReviewBucket[] = orderedPhases.map((phase) => {
    const count = byPhaseCounts.get(phase) ?? 0;
    return {
      phase,
      comments: count,
      sharePercent:
        humanTotal === 0 ? 0 : Math.round((count / humanTotal) * 100),
    };
  });

  const highLeverageSet = new Set(input.playbook?.highLeveragePhases ?? []);
  let highLeverageComments = 0;
  for (const [phase, count] of byPhaseCounts.entries()) {
    if (highLeverageSet.has(phase)) highLeverageComments += count;
  }
  const highLeverageSharePercent =
    humanTotal === 0 || highLeverageSet.size === 0
      ? null
      : Math.round((highLeverageComments / humanTotal) * 100);

  const wsSignals = input.signals.filter((s) => s.signalTarget === "workspace");
  const completedSignals = wsSignals.filter((s) => s.status === "completed");
  const signalLatencies: SignalLatencyPoint[] = [];
  const pickupValues: number[] = [];
  const turnaroundValues: number[] = [];

  for (const s of wsSignals) {
    if (!s.acknowledgedAt) continue;
    const created = Date.parse(s.createdAt);
    const acked = Date.parse(s.acknowledgedAt);
    if (!Number.isFinite(created) || !Number.isFinite(acked)) continue;
    const pickupMs = Math.max(0, acked - created);
    pickupValues.push(pickupMs);

    let turnaroundMs: number | null = null;
    if (s.completedAt) {
      const done = Date.parse(s.completedAt);
      if (Number.isFinite(done)) {
        turnaroundMs = Math.max(0, done - created - (s.waitedMs ?? 0));
        turnaroundValues.push(turnaroundMs);
      }
    }
    signalLatencies.push({
      id: s.id,
      createdAt: s.createdAt,
      pickupMs,
      turnaroundMs,
      status: s.status,
    });
  }

  const sortedPickups = [...pickupValues].sort((a, b) => a - b);

  return {
    humanCommentsTotal: humanTotal,
    highLeverageComments,
    highLeverageSharePercent,
    commentsByPhase,
    workspaceSignalsTotal: wsSignals.length,
    completedSignalsTotal: completedSignals.length,
    medianPickupMs: median(pickupValues),
    p90PickupMs: percentile(sortedPickups, 0.9),
    medianTurnaroundMs: median(turnaroundValues),
    signalLatencies,
    driftTotal: input.drift.totalCount,
    driftFresh: input.drift.freshCount,
    driftStale: input.drift.driftedCount,
    pagesTotal: input.pages.length,
  };
}

function buildCoreAutoMeasures(
  telemetry: CoreImpactTelemetry,
): readonly EvaluatedImpactMeasure[] {
  const out: EvaluatedImpactMeasure[] = [];

  if (telemetry.highLeverageSharePercent !== null) {
    out.push({
      id: "auto-high-leverage-critique",
      metric: "Upstream high-leverage review share",
      target: ">= 60% of human review comments",
      observed: `${telemetry.highLeverageSharePercent}% (${telemetry.highLeverageComments}/${telemetry.humanCommentsTotal})`,
      status:
        telemetry.highLeverageSharePercent >= 60
          ? "met"
          : telemetry.highLeverageSharePercent >= 40
            ? "at-risk"
            : "missed",
      numericValue: telemetry.highLeverageSharePercent,
      numericTarget: 60,
      unit: "%",
      source: "auto-telemetry",
    });
  }

  if (telemetry.medianPickupMs !== null) {
    const secs = Number((telemetry.medianPickupMs / 1000).toFixed(2));
    out.push({
      id: "auto-signal-pickup",
      metric: "Median signal pickup latency",
      target: "<= 5 s",
      observed: `${formatDurationMs(telemetry.medianPickupMs)} (${telemetry.signalLatencies.length} signals)`,
      status:
        telemetry.medianPickupMs <= 5000
          ? "met"
          : telemetry.medianPickupMs <= 15000
            ? "at-risk"
            : "missed",
      numericValue: secs,
      numericTarget: 5,
      unit: "s",
      source: "auto-telemetry",
    });
  }

  if (telemetry.driftTotal > 0) {
    const freshPct = Math.round(
      (telemetry.driftFresh / telemetry.driftTotal) * 100,
    );
    out.push({
      id: "auto-cross-phase-sync",
      metric: "Cross-phase artifact freshness",
      target: "100% aligned (0 drifted)",
      observed: `${freshPct}% (${telemetry.driftFresh}/${telemetry.driftTotal} fresh, ${telemetry.driftStale} drifted)`,
      status:
        telemetry.driftStale === 0
          ? "met"
          : freshPct >= 75
            ? "at-risk"
            : "missed",
      numericValue: freshPct,
      numericTarget: 100,
      unit: "%",
      source: "auto-telemetry",
    });
  }

  return out;
}

function deriveVerdict(
  measures: readonly EvaluatedImpactMeasure[],
): ImpactVerdict {
  const evaluated = measures.filter((m) => m.status !== "pending");
  if (evaluated.length === 0) return "insufficient-data";
  const met = evaluated.filter((m) => m.status === "met").length;
  const missed = evaluated.filter((m) => m.status === "missed").length;
  if (met === evaluated.length) return "validated";
  if (missed === evaluated.length) return "not-validated";
  return "partial";
}

export function evaluateImpactReport(
  input: ImpactEvaluationInput,
): EvaluatedImpactReport {
  const telemetry = computeCoreTelemetry(input);
  const autoMeasures = buildCoreAutoMeasures(telemetry);
  const recorded: EvaluatedImpactMeasure[] = (
    input.stored?.recordedMeasures ?? []
  ).map((m) => ({
    ...m,
    source: "recorded" as const,
  }));

  const measures = [...recorded, ...autoMeasures];
  const evaluated = measures.filter((m) => m.status !== "pending");
  const metCount = evaluated.filter((m) => m.status === "met").length;
  const derivedVerdict = deriveVerdict(measures);
  const verdict = input.stored?.overallVerdict ?? derivedVerdict;

  return {
    summary: input.stored?.summary ?? "",
    verdict,
    verdictOverridden: Boolean(input.stored?.overallVerdict),
    metCount,
    evaluatedCount: evaluated.length,
    totalCount: measures.length,
    measures,
    telemetry,
    updatedAt: input.stored?.updatedAt ?? new Date().toISOString(),
  };
}
