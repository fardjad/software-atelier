import type { ActorRef } from "../access/index.ts";
import type { Comment, UserMessage } from "../signals/index.ts";
import type {
  ChangeOrigin,
  CollectionRecord,
  CollectionRecordsMap,
  Iteration,
  Page,
} from "../workspace/index.ts";

/** Who makes a change, and what says that the user decided it. */
export interface DecisionContext {
  readonly comments: readonly Comment[];
  readonly origin: ChangeOrigin;
  /** Whoever changes this. Missing without a login. */
  readonly actor?: ActorRef;
  /** What the user typed to the agent that changes this, with the oldest first. */
  readonly messages: readonly UserMessage[];
  /**
   * Whether whoever changes this may accept what is proposed and answer what agents ask. A built-in
   * agent with this permission still never decides itself. It can only link to what a person said.
   */
  readonly mayDecide: boolean;
  /**
   * Whether what somebody said still counts as a decision: they may decide here, and nobody ended
   * their key. Pass whoever is saved with a comment or an answer. Without anybody it is from
   * before the login, and counts.
   */
  readonly saidByDecider: (by: ActorRef | undefined) => boolean;
}

/** Everything a Playbook can look at before one of its records is saved. */
export interface RecordSaveContext extends DecisionContext {
  readonly collection: string;
  readonly id: string;
  /** The data as it was passed in, so a missing field can be told apart from a default. */
  readonly input: Readonly<Record<string, unknown>>;
  /** The data after the collection validated it. */
  readonly data: Readonly<Record<string, unknown>>;
  readonly previous: CollectionRecord | null;
  readonly pages: readonly Page[];
  readonly iterations: readonly Iteration[];
  readonly records: CollectionRecordsMap;
}

export interface RecordDeleteContext {
  readonly collection: string;
  readonly record: CollectionRecord;
  readonly pages: readonly Page[];
  readonly iterations: readonly Iteration[];
  readonly records: CollectionRecordsMap;
  readonly comments: readonly Comment[];
  /** Whether whoever deletes this may accept what is proposed and answer what agents ask. */
  readonly mayDecide: boolean;
}
