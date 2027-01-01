import type {
  ActorRef,
  Need,
  NewTask,
  Page,
  Signal,
  SignalTarget,
} from "../../../../model/index.ts";

export interface CommentHost {
  /** `happened` says what somebody did, for the list of who changed what. */
  notify(reason: string, happened?: string): void;
  /** Runs a change to the content of the initiative, under the rules for such changes. */
  change<T>(fn: () => Promise<T>): Promise<T>;
  /** The same for a change that can withdraw or continue the work of an agent. */
  changeSource<T>(fn: () => Promise<T>): Promise<T>;
  /** Whoever asks. Undefined without a login. */
  actor(): ActorRef | undefined;
  /** Without a login, everybody may do everything. */
  may(need: Need): boolean;
  getPage(slug: string): Promise<Page | null>;
  send(input: {
    readonly signalTarget?: SignalTarget;
    readonly tasks: readonly NewTask[];
  }): Promise<Signal>;
}
