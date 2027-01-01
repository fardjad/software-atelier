import type { Comment, Iteration } from "../../../../model/index.ts";
import type { ContentState } from "../../dependencies.ts";

export interface UnarchiveState extends ContentState {
  readonly iterations: readonly Iteration[];
  readonly comments: readonly Comment[];
}

/** The initiative as everyone sees it, which the hook of a Playbook gets parts of. */
export interface UnarchiveContent {
  snapshot(): Promise<UnarchiveState>;
}
