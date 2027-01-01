import { z } from "zod";
import {
  type JsonSchema,
  type Operation,
  type OperationContext,
  type OperationResult,
  operationText,
  pageArtifactId,
  recordArtifactId,
} from "../../../../model/index.ts";
import type { Question } from "../../model/decisions/index.ts";
import type { Grilling } from "../../model/grilling/index.ts";

export const conflict = (page: string, reason: string): OperationResult => ({
  checked: [],
  conflicts: [{ on: pageArtifactId(page), reason }],
});

/** Saves the grilling, together with new questions, and marks it as matching the page. */
export async function save(
  ctx: Pick<OperationContext, "read" | "applyChangeSet" | "reconcile">,
  grilling: Grilling,
  questions: readonly Question[] = [],
): Promise<OperationResult["conflicts"]> {
  const { records } = await ctx.read();
  const before = records.grillings?.find((r) => r.id === grilling.id);
  const { conflicts } = await ctx.applyChangeSet({
    records: [
      ...questions.map((q) => ({
        collection: "questions",
        id: q.id,
        data: q as unknown as Readonly<Record<string, unknown>>,
      })),
      {
        collection: "grillings",
        id: grilling.id,
        ...(before?.revision ? { revision: before.revision } : {}),
        data: grilling as unknown as Readonly<Record<string, unknown>>,
      },
    ],
  });
  if (conflicts.length === 0) {
    await ctx.reconcile({
      [recordArtifactId("grillings", grilling.id)]: grilling.dependsOn,
    });
  }
  return conflicts;
}

/** Defines an operation whose input is checked with a schema. */
export function define<T extends z.ZodType>(
  name: string,
  access: Required<Pick<Operation, "permission" | "saves">>,
  description: string,
  schema: T,
  output: z.ZodType,
  run: (input: z.infer<T>, ctx: OperationContext) => Promise<OperationResult>,
): Operation {
  return {
    name,
    ...access,
    description,
    input: z.toJSONSchema(schema, { io: "input" }) as JsonSchema,
    output: z.toJSONSchema(output) as JsonSchema,
    text: operationText,
    run: async (raw, ctx) => {
      const parsed = schema.safeParse(raw);
      if (!parsed.success) {
        throw new Error(
          `The input is not valid.\n${z.prettifyError(parsed.error)}`,
        );
      }
      return run(parsed.data, ctx);
    },
  };
}

export const pageInput = z.string().min(1).describe("The slug of the page");
export const sentOutput = z.object({
  sent: z.boolean().describe("Whether a task for the next round was sent"),
});
