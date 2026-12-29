import type { ChangeOrigin, UserMessage } from "../../../../model/index.ts";

export interface ChangeSetHost {
  notify(reason: string): void;
  /** Who makes the current change. */
  author(): {
    readonly origin: ChangeOrigin;
    readonly messages: readonly UserMessage[];
  };
}
