import type {
  ActiveAgents,
  CollectionRecord,
  ExternalAgent,
  Initiative,
  Signal,
} from "../../../../model/index.ts";

export interface RouteStore {
  currentInitiativeId(): Promise<string>;
  getInitiative(): Promise<Initiative>;
  listSignals(): Promise<readonly Signal[]>;
  getActiveAgents(): Promise<Readonly<Record<string, ActiveAgents>>>;
  getExternalAgents(): Promise<readonly ExternalAgent[]>;
  listCollectionNames(): Promise<readonly string[]>;
  listRecords(collection: string): Promise<readonly CollectionRecord[]>;
}
