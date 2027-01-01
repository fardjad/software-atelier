import type {
  Comment,
  InitiativeDriftReport,
  Iteration,
  IterationCandidates,
  Signal,
} from "../../../../model/index.ts";
import type { ContentState } from "../../dependencies.ts";

export interface ArchiveState extends ContentState, IterationCandidates {
  readonly iterations: readonly Iteration[];
  readonly comments: readonly Comment[];
  readonly signals: readonly Signal[];
  readonly drift: InitiativeDriftReport;
}

/** The initiative as everyone sees it, which the hook of a Playbook gets parts of. */
export interface ArchiveContent {
  snapshot(): Promise<ArchiveState>;
}
