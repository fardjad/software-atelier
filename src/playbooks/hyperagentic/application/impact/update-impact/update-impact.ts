import { z } from "zod";
import {
  type JsonSchema,
  type Operation,
  operationText,
  pageArtifactId,
} from "../../../../../model/index.ts";
import {
  hasPrompt,
  measureArtifact,
  measuresOf,
  measureTask,
} from "../../../model/impact/index.ts";
import type { UpdateImpactContext } from "./ports/context.ts";

const inputSchema = z.strictObject({
  page: z
    .string()
    .min(1)
    .describe("The slug of the impact page whose measures to update"),
  measures: z
    .array(z.string().min(1))
    .min(1)
    .optional()
    .describe("Only these measures of the page, by their ids"),
  agent: z
    .string()
    .min(1)
    .optional()
    .describe(
      "The agent for the tasks. Leave it out for the one that each measure names, or for Auto",
    ),
});

const ids = (what: string) => z.array(z.string()).describe(what);

export const updateImpact: Operation = {
  name: "update-impact",
  permission: "send-work",
  description:
    "Asks agents for new results of an impact page: one task for each measure, with its prompt. Each agent saves what it found with `record-result`.",
  input: z.toJSONSchema(inputSchema, { io: "input" }) as JsonSchema,
  output: z.toJSONSchema(
    z.object({
      sent: ids("The measures that got a task"),
      busy: ids("The measures that an agent already works on"),
      withoutPrompt: ids(
        "The measures that have no prompt, so somebody has to enter their result",
      ),
    }),
  ) as JsonSchema,
  text: operationText,

  run: async (raw, ctx: UpdateImpactContext) => {
    const { page, measures: only, agent } = inputSchema.parse(raw);
    const { records } = await ctx.read();
    const onPage = measuresOf(records).filter((m) => m.page === page);
    const missing = (only ?? []).filter(
      (id) => !onPage.some((m) => m.id === id),
    );
    if (onPage.length === 0 || missing.length > 0) {
      return {
        checked: [],
        conflicts: missing.length
          ? missing.map((id) => ({
              on: measureArtifact({ id }),
              reason: `The page "${page}" has no such measure.`,
            }))
          : [{ on: pageArtifactId(page), reason: "It has no measure." }],
      };
    }
    const wanted = onPage.filter((m) => only?.includes(m.id) ?? true);
    const sent: string[] = [];
    const busy: string[] = [];
    for (const measure of wanted.filter(hasPrompt)) {
      const isSent = await ctx.sendTask(measureTask(measure, agent));
      (isSent ? sent : busy).push(measure.id);
    }
    const withoutPrompt = wanted.filter((m) => !hasPrompt(m)).map((m) => m.id);
    return { checked: [], conflicts: [], data: { sent, busy, withoutPrompt } };
  },
};
