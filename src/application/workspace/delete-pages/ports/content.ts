import type {
  Comment,
  Iteration,
  IterationCandidates,
  Signal,
} from "../../../../model/index.ts";
import type { ContentState } from "../../dependencies.ts";

export interface DeletePagesState extends ContentState, IterationCandidates {
  readonly iterations: readonly Iteration[];
  readonly comments: readonly Comment[];
  readonly signals: readonly Signal[];
}

/** The initiative as everyone sees it, which the hook of a Playbook gets parts of. */
export interface DeletePagesContent {
  snapshot(): Promise<DeletePagesState>;
}
