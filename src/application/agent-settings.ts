import { z } from "zod";
import type { AgentSettings, PersonalSettings } from "../model/index.ts";

const thinking = z.enum(["off", "low", "medium", "high"]);

export const agentSettingsSchema = z.object({
  active: z.boolean(),
  additionalInstructions: z.string().max(20_000),
  model: z.string(),
  thinking,
  shell: z.boolean(),
  min: z.number().int().min(0),
  max: z.number().int().min(1).max(20),
  idleMinutes: z.number().min(0),
  costLimit: z.number().positive().nullable(),
  skillsOff: z.array(z.string()).readonly(),
  mcpTools: z.record(z.string(), z.array(z.string()).readonly()),
}) satisfies z.ZodType<AgentSettings>;

export const personalSettingsSchema = z.object({
  model: z.string().min(1).exactOptional(),
  thinking: thinking.exactOptional(),
}) satisfies z.ZodType<PersonalSettings>;

/** What the settings screen sends for one agent. */
export const saveAgentSettingsSchema = z.object({
  shared: agentSettingsSchema,
  personal: personalSettingsSchema,
});

/**
 * Reads each setting on its own. A value that this version does not understand counts as not set,
 * so one wrong line in a shared file does not turn off the rest.
 */
function readEach<T extends object>(
  schema: z.ZodObject,
  data: unknown,
): Partial<T> {
  if (typeof data !== "object" || data === null) return {};
  const read: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(schema.shape)) {
    const parsed = z.safeParse(field, Reflect.get(data, key));
    if (parsed.success && parsed.data !== undefined) read[key] = parsed.data;
  }
  return read as Partial<T>;
}

export const readSharedSettings = (data: unknown): Partial<AgentSettings> =>
  readEach<AgentSettings>(agentSettingsSchema, data);

export const readPersonalSettings = (data: unknown): PersonalSettings =>
  readEach<PersonalSettings>(personalSettingsSchema, data);
