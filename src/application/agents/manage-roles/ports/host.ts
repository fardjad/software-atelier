import type { RoleCatalog } from "../../../../model/index.ts";

export interface RoleHost {
  /** `happened` says what somebody did, for the list of who changed what. */
  notify(reason: string, happened?: string): void;
  /** Runs a change to the content of the initiative, under the rules for such changes. */
  change<T>(fn: () => Promise<T>): Promise<T>;
  /** The built-in agents that a Playbook brings. */
  rolesOf(playbookId: string): RoleCatalog;
}
