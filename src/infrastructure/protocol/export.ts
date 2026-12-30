/** The website of an initiative, as the web app gives it to `atelier export`. */
import { z } from "zod";

export const EXPORT_PATH = "/api/export";

/** It names no folder, because the web app writes to none that a request names. */
export const exportRequestSchema = z.object({
  session: z.string(),
  initiative: z.string().optional(),
});

/** The only files of a website, so that an answer cannot name a place outside its folder. */
export const exportedFileSchema = z.enum([
  "index.html",
  "assets/client.js",
  "assets/client.js.map",
  "assets/styles.css",
  "assets/extensions.js",
  "assets/extensions.css",
]);

export const exportResponseSchema = z.union([
  z.object({
    files: z.partialRecord(exportedFileSchema, z.string()),
    /** Extensions that the web app could not load. */
    warnings: z.array(z.string()),
  }),
  z.object({ error: z.string() }),
]);

export type ExportedFile = z.infer<typeof exportedFileSchema>;
export type ExportResponse = z.infer<typeof exportResponseSchema>;
