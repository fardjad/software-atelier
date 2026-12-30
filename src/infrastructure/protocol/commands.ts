import { z } from "zod";

export const COMMAND_PATH = "/api/command";

export const commandRequestSchema = z.object({
  session: z.string(),
  argv: z.array(z.string()).min(1),
  /** The workspace as the caller names it, which commands put into the next command. */
  workspace: z.string(),
});

export const commandResponseSchema = z.object({
  stdout: z.string(),
  stderr: z.string(),
  failed: z.boolean(),
  error: z.string().optional(),
});

export type CommandResponse = z.infer<typeof commandResponseSchema>;
