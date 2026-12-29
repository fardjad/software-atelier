import type { ChangeOrigin, UserMessage } from "../../../../model/index.ts";

export interface RecordHost {
  /** Runs a change that can withdraw or continue the work of an agent. */
  changeSource<T>(fn: () => Promise<T>): Promise<T>;
  notify(reason: string): void;
  /** Who makes the current change. */
  author(): {
    readonly origin: ChangeOrigin;
    readonly messages: readonly UserMessage[];
  };
}
