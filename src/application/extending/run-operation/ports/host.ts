import type { ArtifactId } from "../../../../model/index.ts";

export interface OperationHost {
  /** Runs a change to the content of the initiative, under the rules for such changes. */
  change<T>(fn: () => Promise<T>): Promise<T>;
  /** Lets `fn` save these collections, also for somebody who may not change pages and records. */
  withSaves<T>(saves: readonly string[], fn: () => Promise<T>): Promise<T>;
  /** Throws if whoever runs the operation may not save these artifacts. */
  checkSaveOf(ids: readonly ArtifactId[]): void;
}
