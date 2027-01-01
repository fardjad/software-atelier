import { z } from "zod";

export const SERVER_PATH = "/api/server";

export const serverAddressSchema = z.object({ url: z.string() });

export const serverCodeSchema = z.object({
  folder: z.string(),
  version: z.string(),
  /** Paths relative to an Atelier installation, independent of where it is installed. */
  files: z.record(z.string(), z.string()),
  changed: z.boolean(),
});

/** Shows that the server holds the signing key. */
export const serverProofSchema = z.object({
  /** Where the server is. Another port than the one that the client used means a tunnel. */
  address: z.string(),
  publicKey: z.string(),
  /** Its folder on that machine, with the random id in it. */
  workspace: z.string(),
  signature: z.string(),
});

export const serverStatusSchema = z.object({
  workspace: z.string(),
  code: serverCodeSchema,
  commandSession: z.string().optional(),
  /** Missing if the client did not ask for it, or came through another address. */
  proof: serverProofSchema.optional(),
});

export type ServerCode = z.infer<typeof serverCodeSchema>;
export type ServerStatus = z.infer<typeof serverStatusSchema>;
