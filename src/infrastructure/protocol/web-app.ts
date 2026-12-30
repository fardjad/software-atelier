import { z } from "zod";

export const WEB_APP_PATH = "/api/web-app";

export const webAppAddressSchema = z.object({ url: z.string() });

export const webAppCodeSchema = z.object({
  folder: z.string(),
  version: z.string(),
  /** Paths relative to an Atelier installation, independent of where it is installed. */
  files: z.record(z.string(), z.string()),
  changed: z.boolean(),
});

export const webAppStatusSchema = z.object({
  workspace: z.string(),
  code: webAppCodeSchema,
  commandSession: z.string().optional(),
});

export type WebAppCode = z.infer<typeof webAppCodeSchema>;
export type WebAppStatus = z.infer<typeof webAppStatusSchema>;
