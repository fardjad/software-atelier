/**
 * How an extension signs people in with the account that they have elsewhere. Core holds no code of
 * any provider. It asks the extension who somebody is, and what they may do.
 */
import type { ActorId } from "./actors.ts";
import type { Time } from "./keys.ts";
import type { Lists } from "./lists.ts";
import type { Limits } from "./may.ts";

/** Who somebody is, as an extension found out. */
export interface SignedInIdentity {
  /** What never changes for this person there, so no name and no email address. */
  readonly externalId: string;
  readonly name: string;
  /** What `rightsOf` gets, such as groups. Atelier saves it as JSON, and does not read it. */
  readonly claims?: unknown;
}

/** What somebody may do now, as an extension says. */
export interface SignedInRights {
  readonly lists: Lists;
  /** The ids of initiatives, as people see them. Without it, all, also later ones. */
  readonly initiatives?: readonly string[];
  readonly admin?: boolean;
  /**
   * When all keys of this person end unless they sign in again. Set it if the extension only
   * learns at the sign-in what somebody may do.
   */
  readonly keysEndAt?: Time;
}

/** What an extension exports as `auth` to sign people in. */
export interface AuthProvider {
  /** For the button, such as "Acme". Without it, that is the id of the extension. */
  readonly title?: string;
  /**
   * Which provider this is, as its address, such as "https://login.acme.example". The same
   * `externalId` of another one is somebody else. If it changes, everybody is new.
   */
  readonly issuer: string;
  /** Sends the browser to the provider, which has to come back to `callbackUrl`. */
  startSignIn(callbackUrl: string): Promise<Response>;
  /**
   * Reads the request with which the browser comes back. It has to check that this browser started
   * the sign-in, for example with a cookie. Undefined refuses.
   */
  finishSignIn(request: Request): Promise<SignedInIdentity | undefined>;
  /** Undefined refuses. If it throws or takes too long, nobody knows, and work waits. */
  rightsOf(
    externalId: string,
    claims: unknown,
  ): Promise<SignedInRights | undefined>;
}

/** The part of the server module of an extension that is about signing in. */
export interface AuthBundle {
  readonly auth?: AuthProvider;
}

/** What an extension said about somebody last. `no-answer` is no refusal: nobody knows. */
export type SsoAnswer =
  | (Limits & { readonly admin: boolean; readonly keysEndAt?: Time })
  | "refused"
  | "no-answer";

export type AskSso = (person: ActorId) => SsoAnswer;

/** Which extension signs people in, and who came through it. */
export interface SsoHere {
  readonly extension: string;
  /** They are here and not with the person, because another workspace can have other code. */
  readonly people: Readonly<Record<ActorId, { readonly claims?: unknown }>>;
}
