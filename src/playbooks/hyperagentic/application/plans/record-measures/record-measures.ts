import { z } from "zod";
import { measureSchema, outcomeSchema } from "../../../model/plans/index.ts";
import type { RecordMeasuresAtelier } from "./ports/atelier.ts";

export const editorInput = z.object({
  summary: z.string(),
  outcome: outcomeSchema.optional(),
  measures: z.array(measureSchema),
  revisions: z.object({
    assessment: z.string().optional(),
    measures: z.record(z.string(), z.string()),
  }),
});

export async function recordMeasures(
  atelier: RecordMeasuresAtelier,
  { summary, outcome, measures, revisions }: z.infer<typeof editorInput>,
) {
  const ids = new Set(measures.map(({ id }) => id));
  if (ids.size !== measures.length) {
    return {
      error: "Each measure needs a distinct id.",
      kind: "invalid" as const,
    };
  }

  return atelier.runExclusive(async () => {
    const current = (await atelier.getSnapshot()).records.measures ?? [];
    const assessment = await atelier.getRecord("assessment", "default");
    if (
      assessment?.revision !== revisions.assessment ||
      current.length !== Object.keys(revisions.measures).length ||
      current.some(({ id, revision }) => revisions.measures[id] !== revision)
    ) {
      return {
        error:
          "The measures or assessment changed. Reopen the editor before you save.",
        kind: "conflict" as const,
      };
    }
    const previous = new Map(current.map((record) => [record.id, record]));
    const invalid = measures.find(
      ({ id }) => !previous.has(id) && !/^[a-zA-Z0-9._-]+$/.test(id),
    );
    if (invalid) {
      return {
        error: `Invalid new measure id: ${invalid.id}`,
        kind: "invalid" as const,
      };
    }
    for (const { id } of measures) {
      if (!previous.has(id) && (await atelier.getRecord("measures", id))) {
        return {
          error: `The measure id ${id} is already in use.`,
          kind: "conflict" as const,
        };
      }
    }
    for (const measure of measures) {
      const before = previous.get(measure.id);
      const parsed = measureSchema.safeParse(before?.data);
      if (
        !parsed.success ||
        JSON.stringify(parsed.data) !== JSON.stringify(measure)
      ) {
        await atelier.upsertRecord("measures", measure, measure.id);
      }
    }
    for (const { id } of current) {
      if (!ids.has(id)) await atelier.deleteRecord("measures", id);
    }
    if (
      assessment?.data.summary !== summary ||
      assessment?.data.outcome !== outcome
    ) {
      await atelier.upsertRecord("assessment", {
        summary,
        ...(outcome ? { outcome } : {}),
      });
    }
    return { ok: true };
  });
}
