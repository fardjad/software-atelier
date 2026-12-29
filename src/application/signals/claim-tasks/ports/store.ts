import type {
  CollectionRecord,
  Comment,
  InitiativeDriftReport,
  Page,
  Signal,
} from "../../../../model/index.ts";

export interface ClaimStore {
  runExclusive<T>(fn: () => Promise<T>): Promise<T>;
  areClaimsPaused(): Promise<boolean>;
  currentInitiativeId(): Promise<string>;
  listSignals(): Promise<readonly Signal[]>;
  saveSignals(signals: readonly Signal[]): Promise<void>;
  listPages(): Promise<readonly Page[]>;
  listComments(): Promise<readonly Comment[]>;
  listCollectionNames(): Promise<readonly string[]>;
  listRecords(collection: string): Promise<readonly CollectionRecord[]>;
  getRecord(collection: string, id: string): Promise<CollectionRecord | null>;
  /** The pages and how they depend on each other, for what a claim says about its page. */
  getSnapshot(): Promise<{
    readonly pages: readonly Page[];
    readonly drift: InitiativeDriftReport;
  }>;
}
