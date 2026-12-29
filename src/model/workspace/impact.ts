import type { InitiativeDriftReport } from "./drift.ts";
import type { Page, PhaseId } from "./initiative.ts";
import type { WorkspacePlaybook } from "./playbook.ts";

/** What impact reads of a comment. */
export interface ImpactComment {
  readonly author: "human" | "agent";
  readonly phase: PhaseId;
  readonly context?: { readonly selfDev: boolean };
}

/** What impact reads of a signal: when it was sent, claimed, and finished. */
export interface ImpactSignal {
  readonly id: string;
  readonly signalTarget: string;
  readonly status: "ready" | "claimed" | "waiting" | "done";
  readonly createdAt: string;
  readonly claimedAt?: string;
  readonly finishedAt?: string;
  readonly waitedMs?: number;
}

export interface SignalLatencyPoint {
  readonly id: string;
  readonly createdAt: string;
  readonly timeToClaimMs: number;
  readonly turnaroundMs: number | null;
  readonly status: ImpactSignal["status"];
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
  readonly doneSignalsTotal: number;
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
  readonly numbers: ImpactNumbers;
}

export interface ImpactEvaluationInput {
  readonly pages: readonly Page[];
  readonly comments: readonly ImpactComment[];
  readonly signals: readonly ImpactSignal[];
  readonly drift: InitiativeDriftReport;
  readonly playbook?: WorkspacePlaybook;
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
  const doneSignals = wsSignals.filter((s) => s.status === "done");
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
    if (s.finishedAt) {
      const done = Date.parse(s.finishedAt);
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
    doneSignalsTotal: doneSignals.length,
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

export function evaluateImpact(input: ImpactEvaluationInput): EvaluatedImpact {
  return { numbers: computeNumbers(input) };
}
