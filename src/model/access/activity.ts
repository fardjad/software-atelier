import type { ActorRef } from "./actors.ts";
import type { Time, WorkspaceKey } from "./keys.ts";

/** One line of a log of who changed what. It stays on this machine. */
export interface ActivityEntry {
  readonly at: Time;
  /** Missing if Atelier did it, or somebody without a login. */
  readonly actor?: ActorRef;
  /** For a reader, such as `Changed the page "Goals"`. */
  readonly action: string;
  /** The id of the initiative, if it is about one. */
  readonly initiative?: string;
  /** Only in the log of the registry, which all workspaces share. */
  readonly workspace?: WorkspaceKey;
}
