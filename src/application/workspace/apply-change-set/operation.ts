/** The operation that agents call to save several edits together. */
import { z } from "zod";
import {
  type ChangeSet,
  type JsonSchema,
  type Operation,
  operationText,
  type ValidationIssue,
} from "../../../model/index.ts";

const patchSchema = z.union([
  z.strictObject({
    find: z.string().min(1),
    replace: z.string(),
  }),
  z.strictObject({
    section: z.string().min(1).describe("A heading of the page"),
    body: z.string().optional().describe("Replaces the text of the section"),
    append: z.string().optional().describe("Is added to the section"),
  }),
]);

const revisionSchema = z
  .string()
  .optional()
  .describe("The revision you read. Required if it already exists.");

const changeSetSchema = z.strictObject({
  pages: z
    .array(
      z.strictObject({
        slug: z.string().min(1),
        revision: revisionSchema,
        patches: z
          .array(patchSchema)
          .min(1)
          .optional()
          .describe("Changes parts of the body. Use this or `body`."),
        body: z.string().optional().describe("Replaces the whole body."),
        title: z.string().min(1).optional(),
        summary: z.string().optional(),
        phase: z.string().optional(),
        pageType: z.string().optional(),
        order: z.number().optional(),
        parentSlug: z.string().nullable().optional(),
        dependsOn: z.array(z.string()).optional(),
      }),
    )
    .default([])
    .describe(
      "Fields you leave out keep their value. A new page needs `phase` and `title`.",
    ),
  records: z
    .array(
      z.strictObject({
        collection: z.string().min(1),
        id: z.string().min(1),
        revision: revisionSchema,
        data: z
          .record(z.string(), z.unknown())
          .optional()
          .describe("Replaces the whole record. Use this or `set`."),
        set: z
          .record(z.string(), z.unknown())
          .optional()
          .describe("Changes only these top-level fields."),
      }),
    )
    .default([]),
});

const savedArtifactsSchema = z
  .array(z.object({ id: z.string(), revision: z.string() }))
  .describe("What was saved, with its new revision");

const outputSchema = z.object({
  saved: savedArtifactsSchema,
  drifted: z.array(z.string()).describe("Saved artifacts that are drifted"),
  newIssues: z
    .array(z.string())
    .describe("Validation issues that were not there before"),
});

/** Parses the input of an operation, and explains in plain words what is wrong with it. */
function parseInput<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (result.success) return result.data;
  throw new Error(`The input is not valid.\n${z.prettifyError(result.error)}`);
}

export function parseChangeSet(input: unknown): ChangeSet {
  return parseInput(changeSetSchema, input) as ChangeSet;
}

/** Issues in `after` that `before` does not have. */
function newIssues(
  before: readonly ValidationIssue[],
  after: readonly ValidationIssue[],
): readonly string[] {
  const known = new Set(before.map((i) => i.message));
  return after.filter((i) => !known.has(i.message)).map((i) => i.message);
}

export const applyChangeSet: Operation = {
  name: "apply-change-set",
  permission: "write",
  description:
    "Edits several pages and records together. If one revision is no longer current or one edit is not possible, nothing is saved.",
  input: z.toJSONSchema(changeSetSchema, { io: "input" }) as JsonSchema,
  output: z.toJSONSchema(outputSchema) as JsonSchema,
  text: operationText,
  run: async (input, ctx) => {
    const changes = parseChangeSet(input);
    const before = await ctx.read();
    const { saved, conflicts } = await ctx.applyChangeSet(changes);
    const checked = [
      ...(changes.pages ?? []).map((p) => `page:${p.slug}`),
      ...(changes.records ?? []).map((r) => `record:${r.collection}:${r.id}`),
    ];
    if (conflicts.length > 0) return { checked, conflicts };
    const after = await ctx.read();
    const ids = new Set(saved.map((s) => s.id));
    return {
      checked,
      conflicts,
      data: {
        saved,
        drifted: after.drift.nodes
          .filter((n) => n.drifted && ids.has(n.id))
          .map((n) => n.id),
        newIssues: newIssues(before.validation.issues, after.validation.issues),
      },
    };
  },
};
