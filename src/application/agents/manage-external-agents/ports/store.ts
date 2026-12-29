import type {
  ExternalAgent,
  Initiative,
  Signal,
} from "../../../../model/index.ts";

export interface ExternalAgentStore {
  runExclusive<T>(fn: () => Promise<T>): Promise<T>;
  readTogether<T>(fn: () => Promise<T>): Promise<T>;
  currentInitiativeId(): Promise<string>;
  getInitiative(): Promise<Initiative>;
  listSignals(): Promise<readonly Signal[]>;
  getExternalAgents(): Promise<readonly ExternalAgent[]>;
  saveExternalAgents(agents: readonly ExternalAgent[]): Promise<void>;
}
