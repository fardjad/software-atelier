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
});

export type WebAppCode = z.infer<typeof webAppCodeSchema>;
