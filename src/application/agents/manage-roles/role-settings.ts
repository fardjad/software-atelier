import { z } from "zod";
import {
  type PersonalSettings,
  PI_OUTPUT_LIMITS,
  type RoleLists,
  type RoleSettings,
  type SavedRoleSettings,
} from "../../../model/index.ts";

import type { ToolSettings } from "./agent-tools.ts";

const thinking = z.enum(["off", "low", "medium", "high"]);

export const roleSettingsSchema = z.object({
  active: z.boolean(),
  additionalInstructions: z.string().max(20_000),
  model: z.string(),
  thinking,
  shell: z.boolean(),
  min: z.number().int().min(0),
  max: z.number().int().min(1).max(20),
  idleMinutes: z.number().min(0),
  costLimit: z.number().positive().nullable(),
  maxContextTokens: z.number().int().positive().nullable(),
  skillsOff: z.array(z.string()).readonly(),
  mcpTools: z.record(z.string(), z.array(z.string()).readonly()),
  outputLines: z.number().int().min(0).max(PI_OUTPUT_LIMITS.lines).nullable(),
  outputKb: z.number().int().min(0).max(PI_OUTPUT_LIMITS.kb).nullable(),
  outputShownLines: z.number().int().min(1).max(1000).nullable(),
}) satisfies z.ZodType<RoleSettings>;

export const personalSettingsSchema = z.object({
  model: z.string().min(1).exactOptional(),
  thinking: thinking.exactOptional(),
  extensionsOn: z.array(z.string()).readonly().exactOptional(),
}) satisfies z.ZodType<PersonalSettings>;

/** What a role may do. */
export const roleListsSchema = z.object({
  allow: z
    .union([
      z.literal("everything"),
      z
        .array(
          z.union([
            z.strictObject({ set: z.string() }),
            z.strictObject({ permission: z.string() }),
          ]),
        )
        .readonly(),
    ])
    .exactOptional(),
  block: z.array(z.string()).readonly().exactOptional(),
}) satisfies z.ZodType<RoleLists>;

/** What an agent may use. Whoever can change pages and records can also change this. */
export const roleToolsSchema = z.object({
  skillsOff: roleSettingsSchema.shape.skillsOff,
  mcpTools: roleSettingsSchema.shape.mcpTools,
  extensionsOn: z.array(z.string()).readonly(),
}) satisfies z.ZodType<ToolSettings>;

/**
 * The rest of what the settings screen sends for one agent, which only an admin can change. It
 * refuses the tools, so that nobody believes that they were saved.
 */
export const saveRoleSettingsSchema = z.object({
  shared: roleSettingsSchema.omit({ skillsOff: true, mcpTools: true }).strict(),
  personal: personalSettingsSchema.omit({ extensionsOn: true }).strict(),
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

export const readSharedSettings = (data: unknown): SavedRoleSettings => ({
  ...readEach<RoleSettings>(roleSettingsSchema, data),
  ...readLists(data),
});

/** Lists that nobody can read allow nothing, because a block could be lost otherwise. */
const readLists = (data: unknown): RoleLists =>
  typeof data === "object" && data !== null
    ? (roleListsSchema.safeParse(data).data ?? { allow: [] })
    : {};

export const readPersonalSettings = (data: unknown): PersonalSettings =>
  readEach<PersonalSettings>(personalSettingsSchema, data);
