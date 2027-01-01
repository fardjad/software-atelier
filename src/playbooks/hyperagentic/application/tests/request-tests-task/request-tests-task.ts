import { z } from "zod";
import {
  type JsonSchema,
  type Operation,
  operationText,
} from "../../../../../model/index.ts";
import { testsTask } from "../../../model/tests/index.ts";
import { savedTests } from "../saved-tests.ts";
import type { RequestTestsTaskContext } from "./ports/context.ts";

const inputSchema = z.strictObject({
  agent: z
    .string()
    .optional()
    .describe("The agent for the task. Leave it out for Auto"),
});

export const requestTestsTask: Operation = {
  name: "request-tests-task",
  permission: "send-work",
  description:
    "Sends a task to run all tests of the project, and to fill the view **Tests** or bring it up to date.",
  input: z.toJSONSchema(inputSchema, { io: "input" }) as JsonSchema,
  output: z.toJSONSchema(
    z.object({
      sent: z
        .boolean()
        .describe("False if there already is an unfinished task for it"),
    }),
  ) as JsonSchema,
  text: operationText,

  run: async (raw, ctx: RequestTestsTaskContext) => {
    const { agent } = inputSchema.parse(raw);
    const { tests } = savedTests(await ctx.read());
    const sent = await ctx.sendTask(testsTask(tests, agent));
    return { checked: [], conflicts: [], data: { sent } };
  },
};
