import { z } from "zod";
import type { PlaybookServerContext } from "../../index.ts";
import { measureSchema, outcomeSchema } from "./measures.ts";

const editorInput = z.object({
  summary: z.string(),
  outcome: outcomeSchema.optional(),
  measures: z.array(measureSchema),
  revisions: z.object({
    assessment: z.string().optional(),
    measures: z.record(z.string(), z.string()),
  }),
});

export function registerMeasureRoutes({
  router,
  atelier,
}: PlaybookServerContext) {
  router.put("/impact", async (c) => {
    const input = editorInput.safeParse(await c.req.json().catch(() => null));
    if (!input.success) {
      return c.json({ error: z.prettifyError(input.error) }, 400);
    }
    const { summary, outcome, measures, revisions } = input.data;
    const ids = new Set(measures.map(({ id }) => id));
    if (ids.size !== measures.length) {
      return c.json({ error: "Each measure needs a distinct id." }, 400);
    }

    return atelier.runExclusive(async () => {
      const current = (await atelier.getSnapshot()).records.measures ?? [];
      const assessment = await atelier.getRecord("assessment", "default");
      if (
        assessment?.revision !== revisions.assessment ||
        current.length !== Object.keys(revisions.measures).length ||
        current.some(({ id, revision }) => revisions.measures[id] !== revision)
      ) {
        return c.json(
          {
            error:
              "The measures or assessment changed. Reopen the editor before you save.",
          },
          409,
        );
      }
      const previous = new Map(current.map((record) => [record.id, record]));
      const invalid = measures.find(
        ({ id }) => !previous.has(id) && !/^[a-zA-Z0-9._-]+$/.test(id),
      );
      if (invalid) {
        return c.json({ error: `Invalid new measure id: ${invalid.id}` }, 400);
      }
      for (const { id } of measures) {
        if (!previous.has(id) && (await atelier.getRecord("measures", id))) {
          return c.json(
            { error: `The measure id ${id} is already in use.` },
            409,
          );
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
      return c.json({ ok: true });
    });
  });
}
