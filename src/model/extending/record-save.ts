import type { Comment, UserMessage } from "../signals/index.ts";
import type {
  ChangeOrigin,
  CollectionRecord,
  CollectionRecordsMap,
  Iteration,
  Page,
} from "../workspace/index.ts";

/** Everything a Playbook can look at before one of its records is saved. */
export interface RecordSaveContext {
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
  readonly comments: readonly Comment[];
  readonly origin: ChangeOrigin;
  /** What the user typed to the agent that saves this, with the oldest first. */
  readonly messages: readonly UserMessage[];
}
