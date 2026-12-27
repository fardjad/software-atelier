import { z } from "zod";
import {
  type JsonSchema,
  type Operation,
  recordArtifactId,
} from "../../model/index.ts";
import { decisionTask } from "./decision-tasks.ts";

const inputSchema = z.strictObject({
  decision: z.string().min(1).describe("The id of an accepted decision"),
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

  run: async (raw, ctx) => {
    const { decision } = inputSchema.parse(raw);
    const on = recordArtifactId("decisions", decision);
    const { records } = await ctx.read();
    const record = records.decisions?.find((r) => r.id === decision);
    const reason = !record
      ? "It does not exist."
      : record.data.status !== "accepted"
        ? "It is only proposed. The user has to accept it first."
        : null;
    if (!record || reason) {
      return { checked: [], conflicts: [{ on, reason: reason ?? "" }] };
    }
    const sent = await ctx.sendTask(decisionTask(record));
    return { checked: [`${on} is accepted`], conflicts: [], data: { sent } };
  },
};
