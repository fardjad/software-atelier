import type { PlaybookBundle, RoleCatalog } from "../../../../model/index.ts";

export interface RouteHost {
  inInitiative<T>(id: string, fn: () => Promise<T>): Promise<T>;
  /** What the Playbook of the current initiative says tasks need, or null if it is not loaded. */
  currentPlaybook(): Promise<Pick<PlaybookBundle, "taskOrigins"> | null>;
  /** The built-in agents of the current initiative. */
  roles(): Promise<RoleCatalog>;
}
