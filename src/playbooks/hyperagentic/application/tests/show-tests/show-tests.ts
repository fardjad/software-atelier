import { z } from "zod";
import {
  type JsonSchema,
  type Operation,
  type OperationResult,
  oneLine,
} from "../../../../../model/index.ts";
import {
  FINDINGS,
  findingsOf,
  LAYER_INFO,
  pyramidOf,
  qualitiesOf,
  TEST_LAYERS,
  titleOf,
} from "../../../model/tests/index.ts";
import { savedTests } from "../saved-tests.ts";
import type { ShowTestsContext } from "./ports/context.ts";

const inputSchema = z.strictObject({
  layer: z
    .enum([...TEST_LAYERS, "none"])
    .optional()
    .describe("Lists its files. `none` is for files without a layer"),
});

const outputSchema = z.object({
  layers: z.array(
    z.object({
      layer: z.enum(TEST_LAYERS),
      tests: z.number(),
      files: z.number(),
      ms: z.number(),
      typicalMs: z.number(),
      isolated: z.number().describe("Tests that use nothing outside"),
      covered: z.number().nullable(),
      onlyHere: z.number().nullable(),
    }),
  ),
  findings: z.array(
    z.object({
      kind: z.enum(Object.keys(FINDINGS) as [string, ...string[]]),
      about: z.string(),
      text: z.string(),
      file: z.string().optional(),
    }),
  ),
  files: z
    .array(
      z.object({
        file: z.string(),
        title: z.string(),
        tests: z.number(),
        ms: z.number(),
        reason: z.string().optional(),
      }),
    )
    .optional(),
});

function pyramidText({ data }: OperationResult): string {
  const { layers, findings, files } = data as z.infer<typeof outputSchema>;
  return [
    ...layers.map(
      (l) =>
        `${LAYER_INFO[l.layer].label}: ${l.tests} tests in ${l.files} files, ${Math.round(l.ms)} ms, typical ${l.typicalMs.toFixed(1)} ms, ${l.isolated} use nothing outside${l.onlyHere === null ? "" : `, ${l.onlyHere} lines that no lower layer and not the one beside it runs`}`,
    ),
    ...(files
      ? [
          "",
          ...files.map(
            (f) =>
              `${f.file} (${f.tests}, ${Math.round(f.ms)} ms): ${f.reason ?? "-"}`,
          ),
        ]
      : []),
    "",
    `To look at (${findings.length}):`,
    ...findings.map(
      ({ kind, about, text }) =>
        `${FINDINGS[kind as keyof typeof FINDINGS]}: ${oneLine(about)} | ${oneLine(text)}`,
    ),
  ].join("\n");
}

export const showTests: Operation = {
  name: "show-tests",
  permission: "read",
  description:
    "Shows the test pyramid: how many tests each layer has, what they cost, and what to look at. With `layer`, also its files, with the one that takes most time first.",
  input: z.toJSONSchema(inputSchema, { io: "input" }) as JsonSchema,
  output: z.toJSONSchema(outputSchema) as JsonSchema,
  text: pyramidText,

  run: async (raw, ctx: ShowTestsContext) => {
    const { layer } = inputSchema.parse(raw);
    const { tests } = savedTests(await ctx.read());
    return {
      checked: [],
      conflicts: [],
      data: {
        layers: pyramidOf(tests).map(
          ({ groups: _, uses: _uses, slowest: _slowest, ...rest }) => rest,
        ),
        findings: findingsOf(tests),
        ...(layer
          ? {
              files: tests.groups
                .filter((g) => (g.layer ?? "none") === layer)
                .map((g) => ({
                  file: g.file,
                  title: titleOf(g),
                  tests: g.tests.length,
                  ms: qualitiesOf([g]).ms,
                  ...(g.reason ? { reason: g.reason } : {}),
                }))
                .sort((a, b) => b.ms - a.ms),
            }
          : {}),
      },
    };
  },
};
