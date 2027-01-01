import { z } from "zod";
import {
  type JsonSchema,
  type Operation,
  operationText,
} from "../../../../../model/index.ts";
import {
  findingsOf,
  groupSchema,
  measuredSchema,
} from "../../../model/tests/index.ts";
import { resultOf, savedTests } from "../saved-tests.ts";
import type { ImportTestsContext } from "./ports/context.ts";

const inputSchema = z.strictObject({
  ...measuredSchema.shape,
  groups: z
    .array(z.strictObject(groupSchema.shape))
    .min(1)
    .describe("All test files, each with its tests"),
});

const outputSchema = z.object({
  tests: z.number(),
  added: z.array(z.string()).describe("Files that were not there before"),
  gone: z.array(z.string()).describe("Files that the run does not have"),
  findings: z.number().describe("How much there is to look at"),
});

export const importTests: Operation = {
  name: "import-tests",
  permission: "write",
  description:
    "Saves what a run of all tests found out: each test with its time, and which code they run. It replaces the last run. What was written about a file with `describe-tests` stays, and a file that did not run is removed.",
  input: z.toJSONSchema(inputSchema, { io: "input" }) as JsonSchema,
  output: z.toJSONSchema(outputSchema) as JsonSchema,
  text: operationText,

  run: async (raw, ctx: ImportTestsContext) => {
    const { groups, ...measured } = inputSchema.parse(raw);
    const { tests, edit } = savedTests(await ctx.read());
    const before = new Map(tests.groups.map((g) => [g.file, g]));
    const files = new Set(groups.map((g) => g.file));
    const next = {
      ...tests,
      // Another run without these has no numbers of its own, and the old ones are not its own.
      lines: undefined,
      version: undefined,
      ...measured,
      groups: groups.map((g) => ({ ...before.get(g.file), ...g })),
    };
    return resultOf(await ctx.applyChangeSet(edit(next)), {
      tests: groups.reduce((sum, g) => sum + g.tests.length, 0),
      added: [...files].filter((f) => !before.has(f)),
      gone: [...before.keys()].filter((f) => !files.has(f)),
      findings: findingsOf(next).length,
    });
  },
};
