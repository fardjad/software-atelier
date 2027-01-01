/** What programs without a browser say to the web app about their keys. */
import { z } from "zod";

/** `GET` says whose key it is, and `DELETE` ends it. */
export const KEY_PATH = "/api/key";
/** Where a program asks for a key, and where it gets it after somebody allowed that. */
export const ACCESS_REQUEST_PATH = "/api/access-requests";
/** The page on which a person types the code. */
export const ALLOW_PAGE = "/allow";

/** A program that asks more often gets 429. */
export const COLLECT_EVERY_MS = 1000;

export const keyInfoSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.string(),
  person: z.string(),
  permissions: z.array(z.string()),
  /** Missing if the key works in all of them. */
  initiatives: z.array(z.string()).optional(),
  expiresAt: z.string(),
});
export type KeyInfo = z.infer<typeof keyInfoSchema>;

export const askedSchema = z.object({
  /** For the person who allows it. */
  code: z.string(),
  /** Only with it, the program gets the key. */
  secret: z.string(),
  expiresAt: z.string(),
});
export type Asked = z.infer<typeof askedSchema>;

export const collectedSchema = z.object({
  /** Null while nobody allowed it. */
  key: z.string().nullable(),
});
export type Collected = z.infer<typeof collectedSchema>;

/** What the browser shows before somebody allows a program. */
export interface AccessToAllow {
  readonly kind: "cli" | "controller";
  readonly workspace: string;
  readonly permissions: readonly {
    readonly name: string;
    readonly description: string;
  }[];
}
