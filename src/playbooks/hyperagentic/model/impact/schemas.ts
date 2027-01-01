import { z } from "zod";
import type { ActorRef } from "../../../../model/index.ts";

/** What an impact page wants to reach, and what came of it. */

export const goalSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("number"),
    compare: z.enum(["at-most", "at-least"]),
    value: z.number(),
    unit: z.string().trim().default(""),
  }),
  z.object({ kind: z.literal("text"), text: z.string().trim().min(1) }),
]);

export type Goal = z.infer<typeof goalSchema>;

const resultFields = {
  /** When Atelier saved it. */
  at: z.string().min(1),
  by: z.custom<ActorRef>().optional(),
  evidence: z.string().default(""),
};

/** Each result keeps the goal that it was for. For a number, its goal also says the unit. */
export const resultSchema = z.union([
  z.object({
    goal: goalSchema.options[0],
    value: z.number(),
    ...resultFields,
  }),
  z.object({
    goal: goalSchema.options[1],
    value: z.string(),
    /** For a number, Atelier compares. For a text, whoever measured says it. */
    met: z.boolean(),
    ...resultFields,
  }),
]);

export type MeasureResult = z.infer<typeof resultSchema>;

export const measureSchema = z.object({
  id: z.string().min(1),
  /** The slug of the impact page that it is on. */
  page: z.string().trim().min(1),
  name: z.string().trim().min(1),
  goal: goalSchema,
  /** What an agent does to find the result. Without it, somebody enters the result. */
  prompt: z.string().optional(),
  /** Who measures it. Missing if Atelier chooses. */
  agent: z.string().min(1).optional(),
  /** Who wrote the prompt and chose the agent. Only Atelier sets it. */
  askedBy: z.array(z.custom<ActorRef>()).optional(),
  /** A day such as `2027-01-15`, for what needs time. No result from before it counts. */
  notBefore: z.iso.date().optional(),
  results: z.array(resultSchema).default([]),
  /** Only if the last update found no result. */
  lastTry: z.object({ at: z.string(), reason: z.string() }).optional(),
});

export type Measure = z.infer<typeof measureSchema>;
