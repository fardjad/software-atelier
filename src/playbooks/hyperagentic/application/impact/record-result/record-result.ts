import { z } from "zod";
import {
  type JsonSchema,
  type Operation,
  operationText,
} from "../../../../../model/index.ts";
import {
  MEASURES,
  type Measure,
  type MeasureResult,
  measureArtifact,
  measuredGoal,
  measureOf,
  measureOrigin,
  resultFor,
  resultForm,
} from "../../../model/impact/index.ts";
import type { RecordResultContext } from "./ports/context.ts";

const inputSchema = z.strictObject({
  measure: z.string().min(1).describe("The id of the measure"),
  value: z
    .union([z.number(), z.string()])
    .optional()
    .describe("What you found: a number if the goal is one, or a text"),
  unit: z
    .string()
    .optional()
    .describe("The unit of the number, which has to be the one of the goal"),
  met: z
    .boolean()
    .optional()
    .describe("Only for a goal that is a text: whether it is met"),
  evidence: z
    .string()
    .optional()
    .describe("How you know it: what you saw, and where"),
  reason: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe("Instead of a value: why nobody could find it out"),
});

type Input = z.infer<typeof inputSchema>;

/** What changes in the measure. Throws if the form does not fit the goal. */
function changeFrom(
  measure: Measure,
  { value, reason, ...rest }: Input,
): Pick<Measure, "lastTry"> | { readonly results: readonly MeasureResult[] } {
  const at = new Date().toISOString();
  if (value === undefined) {
    if (reason) return { lastTry: { at, reason } };
    throw new Error("Pass a `value`, or a `reason` why there is none.");
  }
  if (reason) {
    throw new Error(
      "Pass either a `value` or a `reason`. What you want to say about a value belongs in `evidence`.",
    );
  }
  const result = resultFor(measure, { value, ...rest }, at);
  return { results: [...measure.results, result] };
}

export const recordResult: Operation = {
  name: "record-result",
  permission: "write",
  description:
    "Adds a result to a measure of an impact page, with its evidence, or says why there is none. Earlier results stay.",
  input: z.toJSONSchema(inputSchema, { io: "input" }) as JsonSchema,
  output: z.toJSONSchema(
    z.object({
      state: z
        .enum(["met", "not-met", "waits", "not-measured"])
        .describe(
          "What the results say about the goal. Atelier works out separately if the work was done by then",
        ),
      results: z.number().describe("How many results the measure has now"),
    }),
  ) as JsonSchema,
  text: operationText,

  run: async (raw, ctx: RecordResultContext) => {
    const input = inputSchema.parse(raw);
    const on = measureArtifact({ id: input.measure });
    const refuse = (reason: string) => ({
      checked: [],
      conflicts: [{ on, reason }],
    });
    const { records } = await ctx.read();
    const record = records.measures?.find((r) => r.id === input.measure);
    const measure = measureOf(records, input.measure);
    if (!record || !measure) {
      return refuse("There is no such measure.");
    }
    let change: ReturnType<typeof changeFrom>;
    try {
      change = changeFrom(measure, input);
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err);
      return refuse(`${why} Expected: ${JSON.stringify(resultForm(measure))}`);
    }
    const { conflicts } = await ctx.applyChangeSet({
      records: [
        {
          ...{ collection: MEASURES, id: measure.id, set: change },
          ...(record.revision ? { revision: record.revision } : {}),
        },
      ],
    });
    if (conflicts.length > 0) return { checked: [], conflicts };
    await ctx.noteSaved(measureOrigin(measure), [on]);
    const saved = { ...measure, ...change } as Measure;
    return {
      checked: [],
      conflicts: [],
      data: {
        state: measuredGoal(saved, "").state,
        results: saved.results.length,
      },
    };
  },
};
