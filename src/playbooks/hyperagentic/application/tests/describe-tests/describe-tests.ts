import { z } from "zod";
import {
  type JsonSchema,
  type Operation,
  operationText,
} from "../../../../../model/index.ts";
import {
  descriptionSchema,
  findingsOf,
  playedSchema,
  TEST_LAYER_RULE,
  testGapSchema,
} from "../../../model/tests/index.ts";
import { resultOf, savedTests } from "../saved-tests.ts";
import type { DescribeTestsContext } from "./ports/context.ts";

const inputSchema = z.strictObject({
  groups: z
    .array(
      z.strictObject({
        file: z.string().min(1).describe("A file of the last run"),
        ...descriptionSchema.shape,
      }),
    )
    .default([])
    .describe("Changes only the fields that you give"),
  played: z
    .array(playedSchema)
    .optional()
    .describe("Everything that the tests play. It replaces the list"),
  gaps: z
    .array(testGapSchema)
    .optional()
    .describe("What no test would notice. It replaces the list"),
});

const outputSchema = z.object({
  described: z.number(),
  findings: z.number().describe("How much there is to look at"),
});

export const describeTests: Operation = {
  name: "describe-tests",
  permission: "write",
  description: `Says what the tests of a file protect, in which layer of the test pyramid they are, and why. Also what the tests play, and what nothing tests. ${TEST_LAYER_RULE}`,
  input: z.toJSONSchema(inputSchema, { io: "input" }) as JsonSchema,
  output: z.toJSONSchema(outputSchema) as JsonSchema,
  text: operationText,

  run: async (raw, ctx: DescribeTestsContext) => {
    const { groups, played, gaps } = inputSchema.parse(raw);
    const { tests, edit } = savedTests(await ctx.read());
    const described = new Map(groups.map((g) => [g.file, g]));
    const known = new Set(tests.groups.map((g) => g.file));
    const unknown = groups.filter((g) => !known.has(g.file));
    if (unknown.length > 0) {
      return {
        checked: [],
        conflicts: unknown.map(({ file }) => ({
          on: file,
          reason: "The last run has no such file. Run `import-tests` first.",
        })),
      };
    }
    const next = {
      ...tests,
      groups: tests.groups.map((g) => ({ ...g, ...described.get(g.file) })),
      ...(played ? { played } : {}),
      ...(gaps ? { gaps } : {}),
    };
    return resultOf(await ctx.applyChangeSet(edit(next)), {
      described: groups.length,
      findings: findingsOf(next).length,
    });
  },
};
