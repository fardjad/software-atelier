/** What a listener and the web app say to each other. The listener asks again and again. */
import { z } from "zod";

export const LISTEN_PATH = "/api/listen";

export const listenRequestSchema = z.object({
  session: z.string(),
  /**
   * The id of this claim. A listener keeps it until it has the work, so that the web app gives the
   * same claim again if an answer got lost.
   */
  claimRequest: z.string().regex(/^[0-9a-f]{16}$/),
  agent: z.string(),
  name: z.string().optional(),
  roles: z.array(z.string()).optional(),
  /** Whether other people may send it work. */
  shared: z.boolean().optional(),
  initiative: z.string().optional(),
  /** Of the initiative that the listener found before. */
  localName: z.string().optional(),
  target: z.enum(["workspace", "self-dev"]).optional(),
  claimForMs: z.number().positive().optional(),
  /** The workspace as the listener names it, which goes into the next command. */
  workspace: z.string().optional(),
});

/** What the web app says each time, also if it has no work. */
const found = {
  initiative: z.object({ id: z.string(), localName: z.string() }),
  /** Initiatives whose work waits because their Playbook is not loaded. */
  heldBack: z.array(z.string()),
  /** Extensions that the web app could not load. */
  warnings: z.array(z.string()),
};

export const listenResponseSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("nothing"), ...found }),
  /** The line for the agent. */
  z.object({ kind: z.literal("claimed"), payload: z.string(), ...found }),
  /** The initiative is not there now. */
  z.object({ kind: z.literal("waiting"), message: z.string() }),
  /** The web app changed, so ask it again who it is. */
  z.object({ kind: z.literal("retry") }),
  /** The listener cannot go on. */
  z.object({ kind: z.literal("refused"), error: z.string() }),
]);

export type ListenRequest = z.infer<typeof listenRequestSchema>;
export type ListenResponse = z.infer<typeof listenResponseSchema>;
