import type { ActorRef, Need, RoleCatalog } from "../../../../model/index.ts";

export interface ExternalAgentHost {
  /** Whether the login is on. Then every agent has an owner. */
  hasLogin(): boolean;
  /** Whoever asks now. */
  actor(): ActorRef | undefined;
  may(need: Need): boolean;
  /** `happened` says what somebody did, for the list of who changed what. */
  notify(reason: string, happened?: string): void;
  /** The built-in agents of the current initiative. */
  roles(): Promise<RoleCatalog>;
  /** The built-in agents of every Playbook. */
  allRoles(): RoleCatalog["roles"];
  /** Fails if the initiative is not there. */
  requireInitiative(id: string): Promise<void>;
}
