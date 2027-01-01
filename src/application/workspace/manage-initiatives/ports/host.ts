import type { ActorId, ActorRef } from "../../../../model/index.ts";

export interface InitiativeHost {
  /** Runs a change to the content of the initiative, under the rules for such changes. */
  change<T>(fn: () => Promise<T>): Promise<T>;
  /** `happened` says what somebody did, for the list of who changed what. */
  notify(reason: string, happened?: string): void;
  /** Who asks, if somebody signed in. Each person has an open initiative of their own. */
  person(): ActorId | undefined;
  /** Whether an initiative is there for whoever asks, by its local name. */
  reaches(localName: string): boolean;
  /** Whether all of them are. */
  reachesAll(): boolean;
  /** Whoever makes the change. Undefined without a login. */
  actor(): ActorRef | undefined;
}
