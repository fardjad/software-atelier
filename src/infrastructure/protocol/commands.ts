import { z } from "zod";

export const COMMAND_PATH = "/api/command";
/** The tasks that the agent of a shell works on, with commas between them. */
export const TASK_VARIABLE = "ATELIER_TASK";

export const commandRequestSchema = z.object({
  session: z.string(),
  argv: z.array(z.string()).min(1),
  /** The workspace as the caller names it, which commands put into the next command. */
  workspace: z.string(),
  /** The tasks that the caller works on, from `ATELIER_TASK`. `--task` wins. */
  tasks: z.array(z.string()).exactOptional(),
});

export const commandResponseSchema = z.object({
  stdout: z.string(),
  stderr: z.string(),
  failed: z.boolean(),
  error: z.string().optional(),
});

export type CommandResponse = z.infer<typeof commandResponseSchema>;
