import { z } from "zod";
import {
  type JsonSchema,
  type Operation,
  type OperationResult,
  oneLine,
} from "../../../../../model/index.ts";
import {
  CHAIN_GAPS,
  CHAIN_PARTS,
  type ChainPart,
  chainPages,
  chainsOf,
  gapText,
  partText,
} from "../../../model/chains/index.ts";
import type { ListChainsContext } from "./ports/context.ts";

const partSchema = z.object({
  state: z.enum(["done", "unfinished", "missing", "not-needed"]),
  text: z.string(),
});

const outputSchema = z.object({
  chains: z.array(
    z.object({
      problem: z.string().describe("The slug of the problem"),
      title: z.string(),
      pages: z.array(z.string()),
      steps: z.array(z.string()).describe("The ids of the steps of the plan"),
      earlierSteps: z
        .array(
          z.object({
            id: z.string(),
            title: z.string(),
            done: z.boolean(),
            iteration: z.number(),
          }),
        )
        .describe(
          "The steps of plans in iterations, if the chain came back from there",
        ),
      parts: z.record(z.enum(CHAIN_PARTS), partSchema),
      gap: z
        .object({
          kind: z.enum(Object.keys(CHAIN_GAPS) as [string, ...string[]]),
          part: z.enum(CHAIN_PARTS),
          about: z.string().optional(),
          text: z.string(),
        })
        .nullable()
        .describe("What is missing first. Null if the chain is finished"),
    }),
  ),
});

/** One line for each chain, with what is missing first. */
function chainsText({ data }: OperationResult): string {
  const { chains } = data as z.infer<typeof outputSchema>;
  return [
    `Chains (${chains.length}):`,
    ...chains.map(
      ({ problem, title, pages, steps, earlierSteps, parts, gap }) =>
        [
          `${problem}  ${oneLine(title)}`,
          CHAIN_PARTS.map((part) => `${part} ${parts[part]?.state}`).join(", "),
          gap ? `missing first: ${oneLine(gap.text)}` : "finished",
          `pages: ${pages.join(", ")}`,
          ...(steps.length > 0 ? [`steps: ${steps.join(", ")}`] : []),
          ...(earlierSteps.length > 0
            ? [
                `earlier steps: ${earlierSteps.map((s) => `${s.id} (iteration #${s.iteration}${s.done ? "" : ", not done"})`).join(", ")}`,
              ]
            : []),
        ].join(" | "),
    ),
  ].join("\n");
}

export const listChains: Operation = {
  name: "list-chains",
  permission: "read",
  description:
    "Lists the chain of each problem: its discussion, its model, the steps of the plan, and what is missing first.",
  input: z.toJSONSchema(z.strictObject({}), { io: "input" }) as JsonSchema,
  output: z.toJSONSchema(outputSchema) as JsonSchema,
  text: chainsText,

  run: async (raw, ctx: ListChainsContext) => {
    z.strictObject({}).parse(raw);
    const chains = chainsOf(await ctx.read()).map((chain) => {
      const { problem, steps, parts, gap } = chain;
      return {
        problem: problem.slug,
        title: problem.title,
        pages: chainPages(chain).map((p) => p.slug),
        steps: steps.map((s) => s.id),
        earlierSteps: chain.earlier.flatMap(({ iteration, steps }) =>
          steps.map(({ id, title, status }) => ({
            ...{ id, title, done: status === "done" },
            iteration: iteration.number,
          })),
        ),
        parts: Object.fromEntries(
          CHAIN_PARTS.map((part) => [
            part,
            { state: parts[part], text: partText(chain, part) },
          ]),
        ) as Record<ChainPart, z.infer<typeof partSchema>>,
        gap: gap && { ...gap, text: gapText(chain) ?? "" },
      };
    });
    return { checked: [], conflicts: [], data: { chains } };
  },
};
