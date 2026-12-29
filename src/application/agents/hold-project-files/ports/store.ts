import type { Signal } from "../../../../model/index.ts";

export interface ProjectFilesStore {
  runExclusive<T>(fn: () => Promise<T>): Promise<T>;
  currentInitiativeId(): Promise<string>;
  listSignals(): Promise<readonly Signal[]>;
  saveSignals(signals: readonly Signal[]): Promise<void>;
}
