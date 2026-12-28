import { z } from "zod";
import {
  type JsonSchema,
  type Operation,
  operationText,
  recordArtifactId,
} from "../../model/index.ts";
import { whyNotAccepted } from "./decision-checks.ts";
import { decisionTask } from "./decision-tasks.ts";

const inputSchema = z.strictObject({
  decision: z.string().min(1).describe("The id of an accepted decision"),
  agent: z
    .string()
    .optional()
    .describe("The agent for the task. Leave it out for Auto"),
});

export const requestDecisionTask: Operation = {
  name: "request-decision-task",
  description:
    "Sends a task to apply an accepted decision to the pages that it affects. Use it after you record a decision that the user approved, and leave these pages alone.",
  input: z.toJSONSchema(inputSchema, { io: "input" }) as JsonSchema,
  output: z.toJSONSchema(
    z.object({
      sent: z
        .boolean()
        .describe("False if there already is an unfinished task for it"),
    }),
  ) as JsonSchema,
  text: operationText,

  run: async (raw, ctx) => {
    const { decision, agent } = inputSchema.parse(raw);
    const on = recordArtifactId("decisions", decision);
    const { records } = await ctx.read();
    const record = records.decisions?.find((r) => r.id === decision);
    const reason = !record ? "It does not exist." : whyNotAccepted(record.data);
    if (!record || reason) {
      return { checked: [], conflicts: [{ on, reason: reason ?? "" }] };
    }
    const sent = await ctx.sendTask(decisionTask(record, agent));
    return { checked: [`${on} is accepted`], conflicts: [], data: { sent } };
  },
};
