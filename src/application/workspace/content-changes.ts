/** The rules for every change: who makes it, to which initiative, and whether that one allows it. */
import { AsyncLocalStorage } from "node:async_hooks";
import {
  type ActivityEntry,
  type ActorId,
  type ActorRef,
  type ArtifactId,
  type ChangeOrigin,
  collectionOfArtifact,
  type Initiative,
  idInLocalName,
  isPerson,
  isSignalClaimExpired,
  type Need,
  type Signal,
  type UserMessage,
} from "../../model/index.ts";
import { AccessDeniedError, type CheckActors } from "../access/index.ts";

/** What whoever calls the web app may do. It is looked up each time, for the initiative of now. */
export interface CallerRights {
  may(need: Need): boolean;
  /** The same for another initiative, by its local name. */
  mayIn(localName: string, need: Need): boolean;
  /** Whether an initiative is there for them, by its local name. */
  reaches(localName: string): boolean;
  /** Whether that is so for all of them. */
  readonly everywhere: boolean;
}

/** Stands for the enabled phases of the initiative in `saves`, next to names of collections. */
export const PHASES = "phases";

interface CallInProgress {
  readonly origin: ChangeOrigin;
  readonly rights?: CallerRights;
  readonly actor?: ActorRef;
  /** The tasks that an agent says it works on. */
  readonly workingOn?: readonly string[];
}

/** Who makes a change, and what counts of what others said before. */
export interface ChangeAuthor {
  readonly origin: ChangeOrigin;
  readonly actor?: ActorRef;
  readonly messages: readonly UserMessage[];
  readonly mayDecide: boolean;
  /** Whether what somebody said still counts as a decision. Nobody means that there was no login. */
  readonly saidByDecider: (by: ActorRef | undefined) => boolean;
}

export interface ChangeStore {
  runExclusive<T>(fn: () => Promise<T>): Promise<T>;
  afterChange(fn: () => unknown): unknown;
  runInInitiative<T>(id: string, fn: () => Promise<T>): Promise<T>;
  getInitiative(): Promise<Pick<Initiative, "playbookId" | "title">>;
  currentInitiativeId(): Promise<string>;
  findInitiative(id: string): Promise<{ readonly localName: string } | null>;
  getOpenInitiativeId(person?: ActorId): Promise<string | null>;
  listSignals(): Promise<readonly Signal[]>;
  /** Adds a line to the log of who changed what. */
  logActivity(entry: ActivityEntry): Promise<void>;
}

export class ContentChanges {
  readonly #store: ChangeStore;
  readonly #playbooks: { has(playbookId: string): Promise<boolean> };
  readonly #events: {
    publish(event: {
      readonly type: "workspace-updated";
      readonly at: string;
      readonly reason: string;
      readonly initiatives?: readonly string[];
    }): void;
  };
  readonly #lifecycle: { refreshStored(): Promise<void> };
  readonly #origin: ChangeOrigin;
  readonly #byCaller = new AsyncLocalStorage<CallInProgress>();
  /** What the route and the operations that run now write as part of their own work. */
  readonly #saves = new AsyncLocalStorage<readonly string[]>();
  /** The one that the caller names, or the open one that a command found. */
  readonly #initiative = new AsyncLocalStorage<{
    readonly name: string;
    readonly wasNamed: boolean;
  }>();
  readonly #byAgent = new AsyncLocalStorage<readonly UserMessage[]>();
  #login: CheckActors | undefined;

  constructor(ports: {
    readonly store: ChangeStore;
    readonly playbooks: { has(playbookId: string): Promise<boolean> };
    readonly events: {
      publish(event: {
        readonly type: "workspace-updated";
        readonly at: string;
        readonly reason: string;
        readonly initiatives?: readonly string[];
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

  /** From now on, what somebody did earlier counts only while they still may do it. */
  turnOnLogin(login: CheckActors): void {
    this.#login = login;
  }

  /** Undefined without a login. */
  login(): CheckActors | undefined {
    return this.#login;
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
    return this.#initiative.run({ name: id, wasNamed: true }, () =>
      this.#store.runInInitiative(id, fn),
    );
  }

  /** The same for the open one, which a command did not name. It stays this one until `fn` ends. */
  inOpenInitiative<T>(id: string, fn: () => Promise<T>): Promise<T> {
    return this.#initiative.run({ name: id, wasNamed: false }, () =>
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
    return this.#byCaller.run({ origin: "cli" }, fn);
  }

  /** Runs `fn` for whoever a key belongs to. Only the key of a browser speaks for a person. */
  asActor<T>(
    actor: ActorRef,
    /** Without them, `fn` was checked already, or is part of what Atelier does by itself. */
    rights: CallerRights | undefined,
    fn: () => Promise<T>,
    workingOn: readonly string[] = [],
  ): Promise<T> {
    const origin = isPerson(actor)
      ? "browser"
      : actor.kind === "agent"
        ? "agent"
        : "cli";
    return this.#byCaller.run(
      { origin, ...(rights ? { rights } : {}), actor, workingOn },
      fn,
    );
  }

  /** Runs what Atelier does by itself, whoever asks now. It sees all initiatives. */
  byItself<T>(fn: () => Promise<T>): Promise<T> {
    return this.#byCaller.exit(fn);
  }

  /** Lets `fn` save these collections, also for somebody who may not change pages and records. */
  withSaves<T>(saves: readonly string[], fn: () => Promise<T>): Promise<T> {
    if (saves.length === 0) return fn();
    return this.#saves.run([...(this.#saves.getStore() ?? []), ...saves], fn);
  }

  /**
   * Checks what the code of a Playbook or an extension wants to save for somebody: names of
   * collections, `phases`, or null for anything else. What Core saves by itself is not checked.
   */
  checkSave(parts: readonly (string | null)[]): void {
    const rights = this.#byCaller.getStore()?.rights;
    if (!rights || rights.may("write")) return;
    const saves = this.#saves.getStore() ?? [];
    if (parts.every((part) => part !== null && saves.includes(part))) return;
    throw new AccessDeniedError(
      'You need the permission "write" for this. Nothing was changed.',
    );
  }

  /** Checks a change that only an admin makes, such as what the agents may cost. */
  checkAdmin(): void {
    const rights = this.#byCaller.getStore()?.rights;
    if (!rights || rights.may("admin")) return;
    throw new AccessDeniedError(
      "Only an admin can do this, in a browser. Nothing was changed.",
    );
  }

  /** The same for artifacts, such as `page:goals`. */
  checkSaveOf(ids: readonly ArtifactId[]): void {
    this.checkSave(ids.map(collectionOfArtifact));
  }

  /** Whose key it is. Undefined without a login, and for work that nobody asked for. */
  person(): ActorId | undefined {
    return this.actor()?.actorId;
  }

  /** The same, with the key. */
  actor(): ActorRef | undefined {
    return this.#byCaller.getStore()?.actor;
  }

  /** The ids of the tasks that an agent says it works on. */
  workingOn(): readonly string[] {
    return this.#byCaller.getStore()?.workingOn ?? [];
  }

  /** Whether whoever asks may do something. Without a login, everybody may. */
  may(need: Need): boolean {
    return this.#byCaller.getStore()?.rights?.may(need) ?? true;
  }

  mayIn(localName: string, need: Need): boolean {
    return this.#byCaller.getStore()?.rights?.mayIn(localName, need) ?? true;
  }

  /** Whether an initiative is there for whoever asks. */
  reaches(localName: string): boolean {
    return this.#byCaller.getStore()?.rights?.reaches(localName) ?? true;
  }

  /** Whether all initiatives are there for whoever asks. */
  reachesAll(): boolean {
    return this.#byCaller.getStore()?.rights?.everywhere ?? true;
  }

  /** Who makes the current change. */
  async author(): Promise<ChangeAuthor> {
    const messages = this.#byAgent.getStore();
    const caller = this.#byCaller.getStore();
    const said = {
      ...(caller?.actor ? { actor: caller.actor } : {}),
      saidByDecider: await this.#saidByDecider(),
    };
    return {
      ...said,
      origin: this.#originNow(),
      messages: messages ?? [],
      mayDecide: this.may("decide"),
    };
  }

  async #saidByDecider(): Promise<ChangeAuthor["saidByDecider"]> {
    if (!this.#login) return () => true;
    const id = await this.#store.currentInitiativeId();
    const initiative = await this.#store.findInitiative(id);
    if (!initiative) return () => false;
    const mayDecide = await this.#login.whoStillMay(
      "decide",
      initiative.localName,
    );
    return (by) => by === undefined || mayDecide(by);
  }

  #originNow(): ChangeOrigin {
    return this.#byAgent.getStore()
      ? "agent"
      : (this.#byCaller.getStore()?.origin ?? this.#origin);
  }

  /**
   * The browser reads the files again when it hears this, so they have to be saved first.
   * `happened` goes into the log of who changed what, if it is known who did it.
   */
  notify(reason: string, happened?: string): void {
    const initiative = this.#initiative.getStore()?.name;
    const actor = this.actor();
    const at = new Date().toISOString();
    this.#store.afterChange(() =>
      this.#events.publish({
        type: "workspace-updated",
        at,
        reason,
        ...(initiative ? { initiatives: [initiative] } : {}),
      }),
    );
    if (!happened || !actor) return;
    this.#store.afterChange(() =>
      this.#store.logActivity({
        at,
        actor,
        action: happened,
        ...(initiative
          ? { initiative: idInLocalName(initiative) ?? initiative }
          : {}),
      }),
    );
  }

  /**
   * Rejects a change from the CLI that does not say which initiative it means while an agent
   * holds work from one that is not open. The change could otherwise reach the wrong initiative.
   */
  async #assertInitiativeIsClear(): Promise<void> {
    if (
      this.#originNow() === "browser" ||
      this.#initiative.getStore()?.wasNamed
    )
      return;
    const openId = await this.#store.getOpenInitiativeId(this.person());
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
