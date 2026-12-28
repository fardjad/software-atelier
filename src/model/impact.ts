import type { InitiativeDriftReport } from "./dependencies.ts";
import type { Comment, Page, PhaseId } from "./initiative.ts";
import type { Playbook } from "./playbook.ts";
import type { Signal } from "./signals.ts";

export type ImpactOutcome =
  "validated" | "partial" | "not-validated" | "insufficient-data";

export type MeasureStatus = "met" | "at-risk" | "missed" | "pending";

export interface RecordedMeasure {
  readonly id: string;
  readonly name: string;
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
 * What Core stores for Atelier Impact: the summary and the recorded measures of an initiative.
 * Each Playbook renders its own screen for it.
 */
export interface StoredImpact {
  readonly summary: string;
  readonly outcome?: ImpactOutcome;
  readonly recordedMeasures: readonly RecordedMeasure[];
  readonly updatedAt: string;
}

export interface EvaluatedMeasure extends RecordedMeasure {
  readonly source: "calculated" | "recorded";
}

export interface SignalLatencyPoint {
  readonly id: string;
  readonly createdAt: string;
  readonly timeToClaimMs: number;
  readonly turnaroundMs: number | null;
  readonly status: Signal["status"];
}

export interface PhaseReviewBucket {
  readonly phase: PhaseId;
  readonly comments: number;
  readonly sharePercent: number;
}

/**
 * What Core calculates for Atelier Impact from pages, comments, signals, and drift. Playbooks add
 * their own numbers.
 */
export interface ImpactNumbers {
  readonly humanCommentsTotal: number;
  readonly highLeverageComments: number;
  readonly highLeverageSharePercent: number | null;
  readonly commentsByPhase: readonly PhaseReviewBucket[];
  readonly workspaceSignalsTotal: number;
  readonly completedSignalsTotal: number;
  readonly medianTimeToClaimMs: number | null;
  readonly p90TimeToClaimMs: number | null;
  readonly medianTurnaroundMs: number | null;
  readonly signalLatencies: readonly SignalLatencyPoint[];
  readonly driftTotal: number;
  readonly upToDateCount: number;
  readonly driftedCount: number;
  readonly pagesTotal: number;
}

export interface EvaluatedImpact {
  readonly summary: string;
  readonly outcome: ImpactOutcome;
  readonly outcomeOverridden: boolean;
  readonly metCount: number;
  readonly evaluatedCount: number;
  readonly totalCount: number;
  readonly measures: readonly EvaluatedMeasure[];
  readonly numbers: ImpactNumbers;
  readonly updatedAt: string;
}

export interface ImpactEvaluationInput {
  readonly pages: readonly Page[];
  readonly comments: readonly Comment[];
  readonly signals: readonly Signal[];
  readonly drift: InitiativeDriftReport;
  readonly stored: StoredImpact | null;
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

function computeNumbers(input: ImpactEvaluationInput): ImpactNumbers {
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
  const timesToClaim: number[] = [];
  const turnaroundValues: number[] = [];

  for (const s of wsSignals) {
    if (!s.claimedAt) continue;
    const created = Date.parse(s.createdAt);
    const claimed = Date.parse(s.claimedAt);
    if (!Number.isFinite(created) || !Number.isFinite(claimed)) continue;
    const timeToClaimMs = Math.max(0, claimed - created);
    timesToClaim.push(timeToClaimMs);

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
      timeToClaimMs,
      turnaroundMs,
      status: s.status,
    });
  }

  const sortedTimesToClaim = [...timesToClaim].sort((a, b) => a - b);

  return {
    humanCommentsTotal: humanTotal,
    highLeverageComments,
    highLeverageSharePercent,
    commentsByPhase,
    workspaceSignalsTotal: wsSignals.length,
    completedSignalsTotal: completedSignals.length,
    medianTimeToClaimMs: median(timesToClaim),
    p90TimeToClaimMs: percentile(sortedTimesToClaim, 0.9),
    medianTurnaroundMs: median(turnaroundValues),
    signalLatencies,
    driftTotal: input.drift.totalCount,
    upToDateCount: input.drift.upToDateCount,
    driftedCount: input.drift.driftedCount,
    pagesTotal: input.pages.length,
  };
}

function buildCoreAutoMeasures(
  numbers: ImpactNumbers,
): readonly EvaluatedMeasure[] {
  const out: EvaluatedMeasure[] = [];

  if (numbers.highLeverageSharePercent !== null) {
    out.push({
      id: "auto-high-leverage-critique",
      name: "Upstream high-leverage review share",
      target: ">= 60% of human review comments",
      observed: `${numbers.highLeverageSharePercent}% (${numbers.highLeverageComments}/${numbers.humanCommentsTotal})`,
      status:
        numbers.highLeverageSharePercent >= 60
          ? "met"
          : numbers.highLeverageSharePercent >= 40
            ? "at-risk"
            : "missed",
      numericValue: numbers.highLeverageSharePercent,
      numericTarget: 60,
      unit: "%",
      source: "calculated",
    });
  }

  if (numbers.medianTimeToClaimMs !== null) {
    const secs = Number((numbers.medianTimeToClaimMs / 1000).toFixed(2));
    out.push({
      id: "auto-time-to-claim",
      name: "Median time until an agent claims a signal",
      target: "<= 5 s",
      observed: `${formatDurationMs(numbers.medianTimeToClaimMs)} (${numbers.signalLatencies.length} signals)`,
      status:
        numbers.medianTimeToClaimMs <= 5000
          ? "met"
          : numbers.medianTimeToClaimMs <= 15000
            ? "at-risk"
            : "missed",
      numericValue: secs,
      numericTarget: 5,
      unit: "s",
      source: "calculated",
    });
  }

  if (numbers.driftTotal > 0) {
    const upToDatePercent = Math.round(
      (numbers.upToDateCount / numbers.driftTotal) * 100,
    );
    out.push({
      id: "auto-up-to-date",
      name: "Pages and records that are up to date",
      target: "100% (0 drifted)",
      observed: `${upToDatePercent}% (${numbers.upToDateCount}/${numbers.driftTotal} up to date, ${numbers.driftedCount} drifted)`,
      status:
        numbers.driftedCount === 0
          ? "met"
          : upToDatePercent >= 75
            ? "at-risk"
            : "missed",
      numericValue: upToDatePercent,
      numericTarget: 100,
      unit: "%",
      source: "calculated",
    });
  }

  return out;
}

function deriveOutcome(measures: readonly EvaluatedMeasure[]): ImpactOutcome {
  const evaluated = measures.filter((m) => m.status !== "pending");
  if (evaluated.length === 0) return "insufficient-data";
  const met = evaluated.filter((m) => m.status === "met").length;
  const missed = evaluated.filter((m) => m.status === "missed").length;
  if (met === evaluated.length) return "validated";
  if (missed === evaluated.length) return "not-validated";
  return "partial";
}

export function evaluateImpact(input: ImpactEvaluationInput): EvaluatedImpact {
  const numbers = computeNumbers(input);
  const autoMeasures = buildCoreAutoMeasures(numbers);
  const recorded: EvaluatedMeasure[] = (
    input.stored?.recordedMeasures ?? []
  ).map((m) => ({
    ...m,
    source: "recorded" as const,
  }));

  const measures = [...recorded, ...autoMeasures];
  const evaluated = measures.filter((m) => m.status !== "pending");
  const metCount = evaluated.filter((m) => m.status === "met").length;
  const derivedOutcome = deriveOutcome(measures);
  const outcome = input.stored?.outcome ?? derivedOutcome;

  return {
    summary: input.stored?.summary ?? "",
    outcome,
    outcomeOverridden: Boolean(input.stored?.outcome),
    metCount,
    evaluatedCount: evaluated.length,
    totalCount: measures.length,
    measures,
    numbers,
    updatedAt: input.stored?.updatedAt ?? new Date().toISOString(),
  };
}
