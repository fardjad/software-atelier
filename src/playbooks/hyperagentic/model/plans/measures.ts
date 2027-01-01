import { z } from "zod";
import type { CollectionRecordsMap } from "../../../../model/index.ts";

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
