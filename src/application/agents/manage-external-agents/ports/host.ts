import type { RoleCatalog } from "../../../../model/index.ts";

export interface ExternalAgentHost {
  notify(reason: string): void;
  /** The built-in agents of the current initiative. */
  roles(): Promise<RoleCatalog>;
  /** The built-in agents of every Playbook. */
  allRoles(): RoleCatalog["roles"];
  /** Fails if the initiative is not there. */
  requireInitiative(id: string): Promise<void>;
}
