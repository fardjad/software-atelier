import { z } from "zod";

/** The code with which the server closes a connection that must not be tried again. */
export const REFUSED = 4409;

/** Another controller was here, and may come back. A later try works if it does not. */
export const PLACE_KEPT = 4423;

/** The key is missing, or does not work any more. */
export const KEY_REFUSED = 4401;
/** The key works, but not for this. */
export const NOT_ALLOWED = 4403;
/** What the connection is about is not there, or not any more. */
export const NOT_THERE = 4404;

/** The first message of every connection. */
export const keyMessageSchema = z.object({
  type: z.literal("key"),
  key: z.string().min(1),
});

export const keyMessage = (key: string): string =>
  JSON.stringify({ type: "key", key } satisfies z.infer<
    typeof keyMessageSchema
  >);
