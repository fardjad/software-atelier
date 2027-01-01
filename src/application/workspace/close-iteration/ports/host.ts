import type { ActorRef } from "../../../../model/index.ts";

export interface IterationHost {
  /** Runs a change that can withdraw or continue the work of an agent. */
  changeSource<T>(fn: () => Promise<T>): Promise<T>;
  /** `happened` says what somebody did, for the list of who changed what. */
  notify(reason: string, happened?: string): void;
  /** Whoever makes the change. Undefined without a login. */
  actor(): ActorRef | undefined;
}
