import { z } from "zod";
import { OUTSIDE, type Outside, TEST_LAYERS } from "./layers.ts";

const text = z.string().trim().min(1);
const number = z.number().min(0);
const layer = z.enum(TEST_LAYERS);
export const outsideSchema = z.enum(
  Object.keys(OUTSIDE) as [Outside, ...Outside[]],
);

const testSchema = z.object({
  name: text,
  line: z.number().int().min(1).optional(),
  ms: number.default(0).describe("How long it took"),
  status: z.enum(["passed", "failed", "skipped"]).default("passed"),
});

/** What a run of the tests found out. Another run replaces it. */
export const measuredSchema = z.object({
  measuredAt: text.describe("When the tests ran, as an ISO time"),
  version: text.optional().describe("The commit that was tested"),
  runs: z
    .array(z.object({ name: text, command: text, ms: number }))
    .default([])
    .describe("The commands that ran, and how long you wait for each"),
  lines: z
    .object({ total: number, covered: number })
    .optional()
    .describe("Lines of the code of the project, and how many a test runs"),
  layers: z
    .array(
      z.object({
        layer,
        covered: number.describe("Lines that its tests run"),
        onlyHere: number.describe(
          "Of these, the lines that no test of a lower layer, or of the one beside it, runs",
        ),
      }),
    )
    .default([]),
  pieces: z
    .array(
      z.object({
        name: text.describe("The same as `piece` of a group"),
        total: number,
        covered: number,
        lowest: number.describe(
          "Lines that a unit or a narrow integration test runs",
        ),
      }),
    )
    .default([])
    .describe("The parts of the code"),
});

/** What somebody who read the tests of a file says about them. */
export const descriptionSchema = z.object({
  title: text.optional(),
  summary: text.optional().describe("What is protected, in one sentence"),
  piece: text.optional().describe("The part of the code that they test"),
  layer: layer.optional(),
  reason: text
    .optional()
    .describe("Why no lower layer can show this. Only `unit` needs none"),
  uses: z
    .array(outsideSchema)
    .optional()
    .describe("What they really use outside of their own program"),
  lower: z
    .object({ layer, how: text })
    .nullable()
    .optional()
    .describe("A lower layer where they could be, and how. Null if none"),
});

export const groupSchema = descriptionSchema.extend({
  file: text.describe("The path in the project"),
  tests: z.array(testSchema),
});

export const playedSchema = z.object({
  name: text.describe("What the tests play, such as the payment service"),
  comparedBy: text
    .optional()
    .describe("The file of the test that compares it with the real one"),
  notNeeded: text.optional().describe("Why nothing has to compare it"),
});

export const testGapSchema = z.object({
  title: text,
  risk: text.describe("What can break without a test noticing"),
  next: text.optional().describe("The cheapest test that would notice"),
  layer: layer.optional().describe("Where that test belongs"),
  piece: text.optional(),
});

export const testsSchema = z.looseObject({
  ...measuredSchema.partial({ measuredAt: true }).shape,
  groups: z.array(groupSchema).default([]),
  played: z.array(playedSchema).default([]),
  gaps: z.array(testGapSchema).default([]),
});

export type TestCase = z.infer<typeof testSchema>;
export type TestGroup = z.infer<typeof groupSchema>;
export type Tests = z.infer<typeof testsSchema>;
