import type { ActiveAgents, Signal } from "../../../../model/index.ts";

export interface InstanceStore {
  runExclusive<T>(fn: () => Promise<T>): Promise<T>;
  listSignals(): Promise<readonly Signal[]>;
  saveSignals(signals: readonly Signal[]): Promise<void>;
  getActiveAgents(): Promise<Readonly<Record<string, ActiveAgents>>>;
  getActiveAgentsOf(localName: string): Promise<ActiveAgents | null>;
  saveActiveAgents(
    localName: string,
    active: ActiveAgents | null,
  ): Promise<void>;
}
