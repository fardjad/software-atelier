import type {
  Iteration,
  IterationCandidates,
} from "../../../../model/index.ts";
import type { ContentState } from "../../dependencies.ts";

/** The initiative as everyone sees it, which the archive policy of a Playbook gets parts of. */
export interface IterationContent {
  snapshot(): Promise<
    ContentState &
      IterationCandidates & { readonly iterations: readonly Iteration[] }
  >;
}
