import type { PlaybookBundle } from "../../../../model/index.ts";

export interface ReadPlaybook {
  /** What the Playbook of the current initiative says about origins, or null if it is not loaded. */
  currentPlaybook(): Promise<Pick<PlaybookBundle, "taskOrigins"> | null>;
}
