/** What the browser and the web app say about signing in through an extension. */
import { z } from "zod";

/** Which extension signs people in. Everybody can ask, also without a key. */
export const SSO_PATH = "/api/sso";
/** Sends the browser to the provider. */
export const SSO_START_PATH = `${SSO_PATH}/start`;
/** Where the provider sends the browser back. */
export const SSO_CALLBACK_PATH = `${SSO_PATH}/callback`;

export interface SsoView {
  readonly id: string;
  /** For the button, such as "Acme". */
  readonly title: string;
  /** False if nobody can sign in now, because its code is not there. */
  readonly isLoaded: boolean;
}

/** The answer of `SSO_PATH`. */
export interface SsoAnswerView {
  readonly sso: SsoView | null;
}

export const chooseSsoSchema = z.strictObject({
  /** Null turns it off. */
  extension: z.string().max(200).nullable(),
});
export type ChooseSso = z.infer<typeof chooseSsoSchema>;

/** Behind the address after a sign-in that failed. The page has the text for each. */
export const SSO_PROBLEMS = ["refused", "no-answer", "failed"] as const;
export type SsoProblemView = (typeof SSO_PROBLEMS)[number];
export const SSO_PROBLEM_HASH = "#sso-problem=";
