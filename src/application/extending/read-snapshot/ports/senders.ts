import type { Comment, KeyId } from "../../../../model/index.ts";

export interface SnapshotSenders {
  /** Undefined without a login. */
  login():
    | {
        namesOfKeys(
          ids: readonly KeyId[],
        ): Promise<Readonly<Record<KeyId, string>>>;
      }
    | undefined;
  /** The ids of the queued comments that whoever asks does not send with their own. */
  queuedByOthers(comments: readonly Comment[]): Promise<readonly string[]>;
}
