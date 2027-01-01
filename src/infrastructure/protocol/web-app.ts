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

/** Shows that the web app holds the signing key. */
export const webAppProofSchema = z.object({
  /** Where the web app is. Another port than the one that the client used means a tunnel. */
  address: z.string(),
  publicKey: z.string(),
  /** Its folder on that machine, with the random id in it. */
  workspace: z.string(),
  signature: z.string(),
});

export const webAppStatusSchema = z.object({
  workspace: z.string(),
  code: webAppCodeSchema,
  commandSession: z.string().optional(),
  /** Missing if the client did not ask for it, or came through another address. */
  proof: webAppProofSchema.optional(),
});

export type WebAppCode = z.infer<typeof webAppCodeSchema>;
export type WebAppStatus = z.infer<typeof webAppStatusSchema>;
