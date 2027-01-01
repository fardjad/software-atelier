/** What the browser and the web app say to each other when somebody signs in. */
import type { ActorId } from "../../model/index.ts";

export const SIGN_IN_PATH = "/api/sign-in";
export const ME_PATH = "/api/me";

/** What the page shows before somebody clicks. */
export interface LinkInfo {
  /** Whom the link signs in. For a new person, only a suggestion. */
  readonly name: string;
  readonly asksForName: boolean;
  /** Set if this browser is signed in already. */
  readonly replaces?: {
    readonly name: string;
    /** For whom the links are that end together with the key that this browser has. */
    readonly openLinks: readonly string[];
  };
}

export interface SignedIn {
  readonly key: string;
}

/** Whose key a browser has, and what it may do. */
export interface Me {
  readonly id: ActorId;
  readonly name: string;
  readonly isAdmin: boolean;
  readonly permissions: readonly string[];
}
