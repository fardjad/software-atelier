import type { ActorRef } from "../../../../model/index.ts";

export interface ReconcileHost {
  /** Runs a change to the content of the initiative, under the rules for such changes. */
  change<T>(fn: () => Promise<T>): Promise<T>;
  /** `happened` says what somebody did, for the list of who changed what. */
  notify(reason: string, happened?: string): void;
  /** Whoever makes the change. Undefined without a login. */
  actor(): ActorRef | undefined;
}
