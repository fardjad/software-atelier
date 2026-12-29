import type { Signal, Task } from "../../../../model/index.ts";

/** What agents hold while they work: the places of instances and the project files. */
export interface FinishPlaces {
  freePlaces(signals: Signal[], which: (task: Task) => boolean): void;
  /** Remembers the project files that an agent left behind for these tasks. */
  leave(
    signals: Signal[],
    taskIds: readonly string[],
    files: readonly string[],
  ): void;
}
