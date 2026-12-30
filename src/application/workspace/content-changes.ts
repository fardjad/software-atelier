/** The rules for every change: who makes it, to which initiative, and whether that one allows it. */
import { AsyncLocalStorage } from "node:async_hooks";
import {
  type ChangeOrigin,
  type Initiative,
  isSignalClaimExpired,
  type Signal,
  type UserMessage,
} from "../../model/index.ts";

export interface ChangeStore {
  runExclusive<T>(fn: () => Promise<T>): Promise<T>;
  afterChange(fn: () => unknown): unknown;
  runInInitiative<T>(id: string, fn: () => Promise<T>): Promise<T>;
  getInitiative(): Promise<Pick<Initiative, "playbookId" | "title">>;
  getOpenInitiativeId(): Promise<string | null>;
  listSignals(): Promise<readonly Signal[]>;
}

export class ContentChanges {
  readonly #store: ChangeStore;
  readonly #playbooks: { has(playbookId: string): Promise<boolean> };
  readonly #events: {
    publish(event: {
      readonly type: "workspace-updated";
      readonly at: string;
      readonly reason: string;
    }): void;
  };
  readonly #lifecycle: { refreshStored(): Promise<void> };
  readonly #origin: ChangeOrigin;
  readonly #byCommand = new AsyncLocalStorage<true>();
  readonly #initiativeNamed = new AsyncLocalStorage<boolean>();
  readonly #byAgent = new AsyncLocalStorage<readonly UserMessage[]>();

  constructor(ports: {
    readonly store: ChangeStore;
    readonly playbooks: { has(playbookId: string): Promise<boolean> };
    readonly events: {
      publish(event: {
        readonly type: "workspace-updated";
        readonly at: string;
        readonly reason: string;
      }): void;
    };
    readonly lifecycle: { refreshStored(): Promise<void> };
    /** Where the changes come from, if no built-in agent makes them. */
    readonly origin: ChangeOrigin;
  }) {
    this.#store = ports.store;
    this.#playbooks = ports.playbooks;
    this.#events = ports.events;
    this.#lifecycle = ports.lifecycle;
    this.#origin = ports.origin;
  }

  /**
   * Runs a change to the content of an initiative. Without its Playbook, Core does not know the
   * rules for that content, so nothing is saved.
   */
  change<T>(fn: () => Promise<T>): Promise<T> {
    return this.#store.runExclusive(async () => {
      await this.assertWritable();
      await this.#assertInitiativeIsClear();
      return fn();
    });
  }

  /** Like `change`, for changes that can withdraw or continue the work of an agent. */
  changeSource<T>(fn: () => Promise<T>): Promise<T> {
    return this.change(async () => {
      const result = await fn();
      await this.#lifecycle.refreshStored();
      return result;
    });
  }

  /** Rejects a change to the current initiative if its Playbook is not loaded. */
  async assertWritable(): Promise<void> {
    const { playbookId, title } = await this.#store.getInitiative();
    if (await this.#playbooks.has(playbookId)) return;
    throw new Error(
      `The Playbook "${playbookId}" is not loaded, so "${title}" can only be read. Fix the extension that provides it and try again.`,
    );
  }

  /** Makes everything inside `fn` read and change this initiative, whichever one is open. */
  inInitiative<T>(id: string, fn: () => Promise<T>): Promise<T> {
    return this.#initiativeNamed.run(true, () =>
      this.#store.runInInitiative(id, fn),
    );
  }

  /**
   * Runs `fn` as a built-in agent, which must not approve or answer anything for the user.
   * `messages` is what the user typed to it, and not what the agent says about that.
   */
  asAgent<T>(
    fn: () => Promise<T>,
    messages: readonly UserMessage[] = [],
  ): Promise<T> {
    return this.#byAgent.run(messages, fn);
  }

  /** Runs a command in this process without giving it the browser's authority. */
  asCommand<T>(fn: () => Promise<T>): Promise<T> {
    return this.#byCommand.run(true, fn);
  }

  /** Who makes the current change. */
  author(): {
    readonly origin: ChangeOrigin;
    readonly messages: readonly UserMessage[];
  } {
    const messages = this.#byAgent.getStore();
    return messages
      ? { origin: "agent", messages }
      : {
          origin: this.#byCommand.getStore() ? "cli" : this.#origin,
          messages: [],
        };
  }

  /** The browser reads the files again when it hears this, so they have to be saved first. */
  notify(reason: string): void {
    this.#store.afterChange(() =>
      this.#events.publish({
        type: "workspace-updated",
        at: new Date().toISOString(),
        reason,
      }),
    );
  }

  /**
   * Rejects a change from the CLI that does not say which initiative it means while an agent
   * holds work from one that is not open. The change could otherwise reach the wrong initiative.
   */
  async #assertInitiativeIsClear(): Promise<void> {
    if (this.author().origin === "browser" || this.#initiativeNamed.getStore())
      return;
    const openId = await this.#store.getOpenInitiativeId();
    const now = Date.now();
    const held = (await this.#store.listSignals()).find(
      (s) =>
        s.status === "claimed" &&
        !isSignalClaimExpired(s, now) &&
        s.initiativeId !== undefined &&
        s.initiativeId !== openId,
    );
    if (!held || openId === null) return;
    throw new Error(
      `An agent holds work from initiative "${held.initiativeId}", but "${openId}" is open. Add --initiative <id> to say which one you mean. Nothing was changed.`,
    );
  }
}
