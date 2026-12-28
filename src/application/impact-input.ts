import { z } from "zod";
import type { RecordedMeasure, StoredImpact } from "../model/index.ts";

const impactSaveSchema = z.object({
  summary: z.string().default(""),
  outcome: z
    .enum(["validated", "partial", "not-validated", "insufficient-data"])
    .nullable()
    .optional(),
  recordedMeasures: z.array(
    z.object({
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
    }),
  ),
});

/** What the web app and the CLI save as Atelier Impact. Throws an error that says what is wrong. */
export function parseImpact(input: unknown): Omit<StoredImpact, "updatedAt"> {
  const { success, data, error } = impactSaveSchema.safeParse(input);
  if (!success) {
    throw new Error(`The input is not valid.\n${z.prettifyError(error)}`);
  }
  const { summary, outcome, recordedMeasures } = data;
  return {
    summary,
    ...(outcome ? { outcome } : {}),
    // zod adds undefined to the type of a field that can be missing.
    recordedMeasures: recordedMeasures as readonly RecordedMeasure[],
  };
}
