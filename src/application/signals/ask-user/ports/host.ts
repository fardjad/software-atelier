import type {
  CollectionRecord,
  Page,
  PlaybookBundle,
  RecordRef,
} from "../../../../model/index.ts";

export interface AskHost {
  getPage(slug: string): Promise<Page | null>;
  upsertRecord(
    collection: string,
    data: Readonly<Record<string, unknown>>,
    id: string,
  ): Promise<unknown>;
  /** What the Playbook of the initiative says about awaited records. */
  playbook(): Promise<Pick<PlaybookBundle, "awaitedRecords"> | undefined>;
  /** Which of these tasks the claim still holds. */
  checkTasks(
    claimId: string,
    taskIds: readonly string[],
  ): Promise<
    readonly {
      readonly id: string;
      readonly held: boolean;
      readonly reason?: string;
    }[]
  >;
  /** Lets the tasks wait for these records, unless they have replies already. */
  finishTasks(input: {
    readonly claimId: string;
    readonly taskIds: readonly string[];
    readonly result: "waiting";
    readonly waitsFor?: RecordRef;
    readonly alsoWaitsFor?: readonly RecordRef[];
    readonly waitingPages: readonly string[];
    readonly claimForMs?: number;
  }): Promise<{
    readonly answer?: CollectionRecord;
    readonly answers?: readonly CollectionRecord[];
  }>;
}
