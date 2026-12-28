import { z } from "zod";
import {
  isTaskFinal,
  type JsonSchema,
  type Operation,
  operationText,
  recordArtifactId,
} from "../../model/index.ts";
import { whyNotAccepted } from "./decision-checks.ts";
import {
  decisionSource,
  decisionTask,
  pagesWithEarlierVersion,
} from "./decision-tasks.ts";

const inputSchema = z.strictObject({
  decision: z.string().min(1).describe("The id of an accepted decision"),
  earlierOnly: z
    .boolean()
    .default(false)
    .describe(
      "Only correct the pages that still have an earlier version of the decision, because work on it stopped. Use it after a change of the verdict if the other pages should not be updated now",
    ),
  agent: z
    .string()
    .optional()
    .describe("The agent for the task. Leave it out for Auto"),
});

export const requestDecisionTask: Operation = {
  name: "request-decision-task",
  description:
    "Sends a task to apply an accepted decision to the pages that it affects, or with `earlierOnly` only to correct pages that still have an earlier version of it. Use it after you record a decision that the user approved, and leave these pages alone.",
  input: z.toJSONSchema(inputSchema, { io: "input" }) as JsonSchema,
  output: z.toJSONSchema(
    z.object({
      sent: z
        .boolean()
        .describe(
          "False if there is nothing to send, or there already is an unfinished task for it",
        ),
      earlier: z
        .array(z.string())
        .describe("Pages that can still contain an earlier version"),
      note: z.string().optional().describe("Why nothing was sent"),
    }),
  ) as JsonSchema,
  text: operationText,

  run: async (raw, ctx) => {
    const { decision, earlierOnly, agent } = inputSchema.parse(raw);
    const on = recordArtifactId("decisions", decision);
    const { records, pages, drift } = await ctx.read();
    const record = records.decisions?.find((r) => r.id === decision);
    const reason = !record ? "It does not exist." : whyNotAccepted(record.data);
    if (!record || reason) {
      return { checked: [], conflicts: [{ on, reason: reason ?? "" }] };
    }
    const tasks = await ctx.listTasks();
    const earlier = pagesWithEarlierVersion(decision, { tasks, pages, drift });
    const all = decisionSource(record);
    // The task for all pages also corrects these.
    const covered =
      earlierOnly &&
      tasks.some(
        (t) =>
          t.source?.kind === all.kind &&
          t.source.id === all.id &&
          !isTaskFinal(t),
      );
    const task = covered
      ? null
      : decisionTask(record, { earlier, earlierOnly, agent });
    const sent = task ? await ctx.sendTask(task) : false;
    const note = sent
      ? undefined
      : task
        ? "An unfinished task already does this."
        : covered
          ? "The unfinished task that applies the decision covers these pages."
          : "No page has an earlier version of the decision.";
    return {
      checked: [`${on} is accepted`],
      conflicts: [],
      data: { sent, earlier: [...earlier], ...(note ? { note } : {}) },
    };
  },
};
