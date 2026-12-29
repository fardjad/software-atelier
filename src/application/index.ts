import type { ReadSnapshot, RunOperation } from "./extending/index.ts";
import type { ReadSignals, SendSignal } from "./signals/index.ts";
import type {
  ManageInitiatives,
  ReadContent,
  SaveRecord,
} from "./workspace/index.ts";

export type { InitiativeSnapshot } from "./extending/index.ts";

/** What Playbooks, extensions, and library callers can do in an initiative. */
export interface Atelier {
  readonly getSnapshot: ReadSnapshot["getSnapshot"];
  readonly getRecord: ReadContent["getRecord"];
  readonly upsertRecord: SaveRecord["upsertRecord"];
  readonly deleteRecord: SaveRecord["deleteRecord"];
  readonly updateInitiative: ManageInitiatives["updateInitiative"];
  readonly runOperation: RunOperation["runOperation"];
  /** Holds the write lock across a read and the changes that depend on it. */
  runExclusive<T>(fn: () => Promise<T>): Promise<T>;
  readonly emitSignal: SendSignal["send"];
  /** Whether a task waits for this record. */
  isAwaited(collection: string, id: string): Promise<boolean>;
  readonly listUnfinishedOrigins: ReadSignals["unfinishedOrigins"];
  readonly findOpenSeries: ReadSignals["openSeries"];
}
