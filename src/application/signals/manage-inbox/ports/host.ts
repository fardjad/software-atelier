import type { ActorId } from "../../../../model/index.ts";

export interface InboxHost {
  /** Who asks, if somebody signed in. Each person has seen marks of their own. */
  person(): ActorId | undefined;
  /** `happened` says what somebody did, for the list of who changed what. */
  notify(reason: string, happened?: string): void;
}
