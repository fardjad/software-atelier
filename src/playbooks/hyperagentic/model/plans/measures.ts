import { z } from "zod";
import type {
  CollectionRecordsMap,
  ImpactNumbers,
} from "../../../../model/index.ts";

export const CHECK_MEASURES_ACTION = "check-measures";
export const RECORD_MEASURES_INSTRUCTIONS =
  "Read the measure definitions on the plan. For each measure, run `atelier hyperagentic record upsert measures --id <measure-id> --json <file>` with the same id as in the plan. Include its name, target, observed result, status (met, at-risk, missed, or pending), and evidence when available. Save the summary and optional outcome with `atelier hyperagentic record upsert assessment --json <file>`.";

export interface PlanMeasure {
  readonly id: string;
  readonly name: string;
  readonly target: string;
  readonly timeframe: string;
  readonly dataSource?: string;
  readonly extractionTool?: string;
}

export const measureSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  target: z.string().default(""),
  baseline: z.string().optional(),
  timeframe: z.string().optional(),
  dataSource: z.string().optional(),
  extractionTool: z.string().optional(),
  observed: z.string().default(""),
  status: z.enum(["met", "at-risk", "missed", "pending"]),
  evidence: z.string().optional(),
  numericValue: z.number().optional(),
  numericTarget: z.number().optional(),
  unit: z.string().optional(),
});

export const outcomeSchema = z.enum([
  "validated",
  "partial",
  "not-validated",
  "insufficient-data",
]);

export const assessmentSchema = z.object({
  summary: z.string().default(""),
  outcome: outcomeSchema.optional(),
  updatedAt: z.string(),
});

export type RecordedMeasure = z.infer<typeof measureSchema>;
export type MeasureStatus = RecordedMeasure["status"];
export type ImpactOutcome = z.infer<typeof outcomeSchema>;
export type PlanAssessment = z.infer<typeof assessmentSchema>;

export const measuresOf = (
  records: CollectionRecordsMap,
): readonly RecordedMeasure[] =>
  (records.measures ?? []).flatMap(({ id, data }) => {
    const parsed = measureSchema.safeParse({ ...data, id });
    return parsed.success ? [parsed.data] : [];
  });

export const assessmentOf = (
  records: CollectionRecordsMap,
): PlanAssessment | undefined =>
  assessmentSchema.safeParse(records.assessment?.[0]?.data).data;

export const scoreOf = (measures: readonly RecordedMeasure[]) => ({
  met: measures.filter((m) => m.status === "met").length,
  evaluated: measures.filter((m) => m.status !== "pending").length,
});

function formatDurationMs(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

export function workMeasures(
  numbers: ImpactNumbers,
): readonly RecordedMeasure[] {
  const out: RecordedMeasure[] = [];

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
    });
  }

  return out;
}

export function deriveOutcome(
  measures: readonly RecordedMeasure[],
): ImpactOutcome {
  const evaluated = measures.filter((m) => m.status !== "pending");
  if (evaluated.length === 0) return "insufficient-data";
  const met = evaluated.filter((m) => m.status === "met").length;
  const missed = evaluated.filter((m) => m.status === "missed").length;
  if (met === evaluated.length) return "validated";
  if (missed === evaluated.length) return "not-validated";
  return "partial";
}
