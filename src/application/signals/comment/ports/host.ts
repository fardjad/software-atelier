import type {
  NewTask,
  Page,
  Signal,
  SignalTarget,
} from "../../../../model/index.ts";

export interface CommentHost {
  notify(reason: string): void;
  /** Runs a change to the content of the initiative, under the rules for such changes. */
  change<T>(fn: () => Promise<T>): Promise<T>;
  /** The same for a change that can withdraw or continue the work of an agent. */
  changeSource<T>(fn: () => Promise<T>): Promise<T>;
  getPage(slug: string): Promise<Page | null>;
  send(input: {
    readonly signalTarget?: SignalTarget;
    readonly tasks: readonly NewTask[];
  }): Promise<Signal>;
}
