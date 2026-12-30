import type { ActiveAgents } from "../../../../model/index.ts";
import type { StoredSnapshot } from "../snapshot.ts";

export interface SnapshotStore {
  /**
   * Runs `fn`, which only reads, so that it sees each change completely or not at all. `fn` can
   * run more than once.
   */
  readTogether<T>(fn: () => Promise<T>): Promise<T>;
  /** What the stored files say, before the use case adds impact and running program data. */
  getSnapshot(): Promise<StoredSnapshot>;
  /** The built-in agents that run, by initiative. An entry can be expired. */
  getActiveAgents(): Promise<Readonly<Record<string, ActiveAgents>>>;
}
