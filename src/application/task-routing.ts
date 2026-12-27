/** Decides which agent gets a task, and why a task still has to wait. Changes nothing. */

import {
  type ActiveAgents,
  type AgentCatalog,
  autoAgentFor,
  capabilitiesOf,
  type ExternalAgent,
  externalAgentStatus,
  isAble,
  isTaskClaimable,
  isTaskFinal,
  type Signal,
  type SignalItem,
  type Task,
  type TaskNeeds,
  type TaskSource,
  taskSourceOf,
} from "../model/index.ts";
import { threadOfItem } from "./conversation.ts";

/** An instance of a built-in agent that asks for work. */
export interface InstanceClaimant {
  readonly agent: string;
  readonly instance: string;
  readonly initiativeId: string;
  /** Only replies in these threads, because the instance still has their context. */
  readonly threads?: readonly string[];
  /** Another instance still has the context of these threads. */
  readonly notThreads?: readonly string[];
}

/** An agent of the user that asks for work with its listener. */
export interface ExternalClaimant {
  readonly external: true;
  readonly initiativeId: string;
  readonly agent: string;
  /** Without them, it can do everything. */
  readonly capabilities?: readonly string[];
}

export type Claimant = InstanceClaimant | ExternalClaimant;

/** Who has something or wants it. An agent never has to wait for itself. */
interface Holder {
  readonly agent?: string | undefined;
  readonly instance?: string | undefined;
}

export interface Assignment {
  /** The built-in agent that handles the task, or null if none can. */
  readonly agent: string | null;
  /** Whether that agent runs now. */
  readonly active: boolean;
  /** The only external agent that gets the task. The user chose it, or it had the thread before. */
  readonly external?: string;
  /** An external agent needs one of these capabilities. Null means that any agent can do it. */
  readonly oneOf: readonly string[] | null;
  /** The user chose this agent, and it is not there. The task waits for it. */
  readonly away?: string;
  /** Whether the task has the project files for itself from the start. */
  readonly editsProjectFiles: boolean;
  readonly needs: TaskNeeds | null;
}

export interface Holdup {
  readonly kind:
    | "agent"
    | "model"
    | "dependency"
    | "thread"
    | "project-files"
    | "artifact";
  readonly reason: string;
}

export interface InitiativeRules {
  readonly catalog: AgentCatalog;
  readonly needsOf: (source: TaskSource) => TaskNeeds | null;
}

export const nameOf = (item: SignalItem | undefined): string =>
  item?.target?.label ?? item?.message.split("\n")[0]?.slice(0, 60) ?? "a task";

const SCREEN_TARGETS: ReadonlySet<string> = new Set([
  "section",
  "view",
  "ui-element",
  "screen-region",
  "text-selection",
]);

/** The page or record that a task is about, if that is known before it starts. */
export function artifactOf(item: SignalItem | undefined): string | null {
  const target = item?.target;
  // A Self-Dev comment is about the screen and not about the page on it.
  if (!target || item?.action === "self-dev-edit") return null;
  const page =
    target.textSelection?.pageSlug ?? (target.kind === "page" && target.id);
  if (page) return `page:${page}`;
  // Other kinds that Core knows are places on the screen. A Playbook adds kinds for its records.
  return SCREEN_TARGETS.has(target.kind) ? null : `${target.kind}:${target.id}`;
}

/** Whether a task is about this page or record, or changed it along the way. */
export function touches(
  artifact: string,
  item: SignalItem | undefined,
  task: Task,
): boolean {
  if (artifactOf(item) === artifact) return true;
  if (artifact.startsWith("page:")) {
    return task.changed?.includes(artifact) ?? false;
  }
  // A target says `decision:<id>` where a record is saved as `record:decisions:<id>`.
  const id = artifact.slice(artifact.indexOf(":"));
  return (
    task.changed?.some((c) => c.startsWith("record:") && c.endsWith(id)) ??
    false
  );
}

export class TaskRouting {
  readonly #signals: readonly Signal[];
  readonly #active: Readonly<Record<string, ActiveAgents>>;
  readonly #external: readonly ExternalAgent[];
  readonly #now: number;
  readonly #load: (signal: Signal) => Promise<InitiativeRules | null>;
  readonly #rules = new Map<string, Promise<InitiativeRules | null>>();

  constructor(input: {
    readonly signals: readonly Signal[];
    readonly active: Readonly<Record<string, ActiveAgents>>;
    readonly external?: readonly ExternalAgent[];
    readonly load: (signal: Signal) => Promise<InitiativeRules | null>;
    readonly now?: number;
  }) {
    this.#signals = input.signals;
    this.#now = input.now ?? Date.now();
    this.#load = input.load;
    this.#external = input.external ?? [];
    this.#active = Object.fromEntries(
      Object.entries(input.active).filter(
        ([, entry]) => Date.parse(entry.expiresAt) > this.#now,
      ),
    );
  }

  /** Whether a controller runs for any initiative. Without one, listeners get everything. */
  get anyActive(): boolean {
    return Object.keys(this.#active).length > 0;
  }

  activeIn(signal: Signal): ActiveAgents | undefined {
    return this.#active[signal.initiativeId ?? ""];
  }

  async assign(signal: Signal, index: number): Promise<Assignment> {
    const item = signal.items[index];
    const rules = await this.#rulesOf(signal);
    const none = {
      agent: null,
      active: false,
      editsProjectFiles: true,
      oneOf: null,
      needs: null,
    };
    if (!item || !rules) return none;
    if (item.forExternalAgent && !item.agent) return none;
    const { catalog } = rules;
    const source = taskSourceOf(item);
    const needs = source ? rules.needsOf(source) : null;
    const running = new Set(this.activeIn(signal)?.agents.map((a) => a.id));

    // The agent that asked still knows what the answer is for.
    const asked = this.askerOf(signal, index);
    if (asked && !signal.tasks?.[index]?.instance) {
      return { ...none, needs, external: asked };
    }

    const chosen = asked ?? item.agent;
    if (chosen && !catalog.agents.some((a) => a.id === chosen)) {
      return {
        ...none,
        needs,
        external: chosen,
        ...(this.#isThere(chosen, signal)
          ? {}
          : {
              away: `${this.#agentIn(signal, chosen)?.name ?? chosen}, which is not listening${this.#isThere(chosen, signal, true) ? " for this kind of signal" : ""}`,
            }),
      };
    }
    const last = chosen ? undefined : this.#lastInThread(signal, item);
    if (last && !needs && !running.has(last) && this.#isThere(last, signal)) {
      return { ...none, external: last };
    }

    // The capability is read now, because the plan may have changed since the step was sent.
    const able = catalog.agents.filter(
      (a) => needs?.capability && a.capabilities.includes(needs.capability),
    );
    const agent =
      chosen ??
      (needs
        ? (able.find((a) => running.has(a.id)) ?? able[0])?.id
        : ((last && running.has(last) ? last : undefined) ??
          autoAgentFor(
            catalog,
            item.autoRule && catalog.auto[item.autoRule]
              ? item.autoRule
              : item.action,
          )));
    const definition = catalog.agents.find((a) => a.id === agent);
    const oneOf = needs?.capability
      ? [needs.capability]
      : needs
        ? null
        : capabilitiesOf(catalog, agent);
    if (!definition) return { ...none, needs, oneOf };

    const work = needs
      ? needs.capability
        ? [needs.capability]
        : []
      : definition.capabilities;
    const edits = (id: string) =>
      catalog.capabilities.find((c) => c.id === id)?.editsProjectFiles ?? true;
    return {
      agent: definition.id,
      active: running.has(definition.id),
      editsProjectFiles: work.every(edits),
      needs,
      oneOf,
      ...(chosen && !running.has(chosen)
        ? { away: `the ${definition.name}, which does not run` }
        : {}),
    };
  }

  /** The agent that asked the question of an answered task, as long as it is there. */
  askerOf(signal: Signal, index: number): string | undefined {
    const task = signal.tasks?.[index];
    if (!task?.answerPending || !task.agent) return undefined;
    const isThere = task.instance
      ? this.activeIn(signal)?.instances.includes(task.instance)
      : this.#isThere(task.agent, signal);
    return isThere ? task.agent : undefined;
  }

  /** The external agent with this id in the initiative of a signal. */
  #agentIn(signal: Signal, id: string): ExternalAgent | undefined {
    return this.#external.find(
      (a) => a.id === id && a.initiativeId === signal.initiativeId,
    );
  }

  /** Whether an external agent listens or works, and gets signals like this one. */
  #isThere(id: string, signal: Signal, anyTarget = false): boolean {
    const agent = this.#agentIn(signal, id);
    return (
      agent !== undefined &&
      (anyTarget || !agent.target || agent.target === signal.signalTarget) &&
      externalAgentStatus(agent, this.#signals, this.#now) !== "away"
    );
  }

  /** The agent that handled the thread last. It knows it best, even if its context is gone. */
  #lastInThread(signal: Signal, item: SignalItem): string | undefined {
    if (!item.thread) return undefined;
    let last: { readonly agent?: string | undefined } = item.thread;
    for (const { item: other, task } of this.#tasksIn(signal, item.thread.id)) {
      if (other !== item && task.claimId) last = { agent: task.agent };
    }
    return last.agent;
  }

  /** The tasks of a thread, in the order in which they were sent. */
  *#tasksIn({ initiativeId }: Signal, thread: string) {
    for (const signal of this.#signals) {
      if (signal.initiativeId !== initiativeId) continue;
      for (const [i, task] of (signal.tasks ?? []).entries()) {
        const item = signal.items[i];
        if (threadOfItem(item) === thread) yield { signal, item, task };
      }
    }
  }

  /** Whether this claimant gets the task now. */
  async mayTake(
    signal: Signal,
    index: number,
    /** Without one, it is an agent that can do everything and has no name. */
    by: Claimant | undefined,
    visited: ReadonlySet<string> = new Set(),
  ): Promise<boolean> {
    const task = signal.tasks?.[index];
    if (!task || !isTaskClaimable(task, this.#now)) return false;
    const external = by && "external" in by ? by : undefined;
    const instance = by && !("external" in by) ? by : undefined;
    if (by && signal.initiativeId !== by.initiativeId) return false;
    // The instance that asked still has the context, so nobody else gets the answer.
    if (
      task.answerPending &&
      task.instance &&
      task.instance !== instance?.instance &&
      this.activeIn(signal)?.instances.includes(task.instance)
    ) {
      return false;
    }
    const assignment = await this.assign(signal, index);
    if (instance) {
      if (!assignment.active || assignment.agent !== instance.agent)
        return false;
    } else if (assignment.active) {
      return false;
    } else if (assignment.external) {
      if (assignment.external !== by?.agent) return false;
    } else if (assignment.away || !isAble(external ?? {}, assignment.oneOf)) {
      return false;
    }
    if (!by && !this.anyActive) return true;
    return !(await this.holdup(signal, index, assignment, by ?? {}, visited));
  }

  /** Why a task cannot start yet, or null if it can. */
  async holdup(
    signal: Signal,
    index: number,
    assignment: Assignment,
    by: Holder | Claimant = {},
    visited: ReadonlySet<string> = new Set(),
  ): Promise<Holdup | null> {
    const entry = this.activeIn(signal);
    const { away, external } = assignment;
    if (away && !(external && external === by.agent)) {
      return { kind: "agent", reason: `Waits for ${away}` };
    }
    const missing = entry?.agents.find(
      (a) => a.id === assignment.agent,
    )?.problem;
    if (missing) return { kind: "model", reason: missing };

    for (const { id, title, done } of assignment.needs?.dependencies ?? []) {
      if (done) continue;
      // Without a controller, an agent that gets several steps follows their order itself.
      const own =
        !entry && (await this.#getsToo(signal, index, id, by, visited));
      if (!own) return { kind: "dependency", reason: `After "${title}"` };
    }

    const item = signal.items[index];
    if (item?.thread) {
      for (const other of this.#tasksIn(signal, item.thread.id)) {
        // Comments that were sent together go to one instance, in their order.
        if (other.signal.id === signal.id) break;
        if (isTaskFinal(other.task)) continue;
        if (isSame(by, other.task)) continue;
        const waits =
          other.task.status === "waiting"
            ? ", which waits for your answer"
            : "";
        const reason = `After your earlier comment in this thread${waits}`;
        return { kind: "thread", reason };
      }
    }

    const artifact = artifactOf(item);
    const editsFiles =
      "external" in by
        ? await this.editsAsExternal(signal, assignment, by)
        : !assignment.active || assignment.editsProjectFiles;
    for (const other of this.#signals) {
      for (const [i, task] of (other.tasks ?? []).entries()) {
        if (!this.#holds(other, task)) continue;
        // Another initiative can have an agent of the same name.
        const here = other.initiativeId === signal.initiativeId;
        if (here && isSame(by, task)) continue;
        const item = other.items[i];
        const waits =
          task.status === "waiting" ? ", which waits for your answer" : "";
        const hasFiles =
          task.editsProjectFiles ||
          (!task.instance && !task.leavesProjectFiles);
        if (editsFiles && hasFiles) {
          return {
            kind: "project-files",
            reason: `Project files are in use by "${nameOf(item)}"${waits}`,
          };
        }
        if (artifact && here && touches(artifact, item, task)) {
          return {
            kind: "artifact",
            reason: `Another agent is changing the same page or record for "${nameOf(item)}"${waits}`,
          };
        }
      }
    }
    return null;
  }

  /** Whether an external agent changes files of the project for a task, as far as we can know. */
  async editsAsExternal(
    signal: Signal,
    { needs }: Assignment,
    { capabilities }: ExternalClaimant,
  ): Promise<boolean> {
    const rules = await this.#rulesOf(signal);
    const edits = (id: string) =>
      rules?.catalog.capabilities.find((c) => c.id === id)?.editsProjectFiles ??
      true;
    if (needs?.capability) return edits(needs.capability);
    return capabilities?.some(edits) ?? true;
  }

  /** Whether this agent also has the task for a step, or gets it now. */
  async #getsToo(
    signal: Signal,
    index: number,
    step: string,
    by: Holder | Claimant,
    visited: ReadonlySet<string>,
  ): Promise<boolean> {
    const kind = signal.tasks?.[index]?.source?.kind;
    // Nobody is going to do it. `unreachable` closes the task.
    const next = kind && this.#unfinished(signal, { kind, id: step });
    if (!next || visited.has(step)) return true;
    const task = next.signal.tasks?.[next.index];
    if (!task || isSame(by, task)) return true;
    return this.mayTake(
      next.signal,
      next.index,
      "external" in by ? by : undefined,
      new Set([...visited, step]),
    );
  }

  /**
   * Why a task cannot start yet, for the user. If external agents could do it, it only waits if it
   * does for each of them.
   */
  async reasonToWait(signal: Signal, index: number): Promise<string | null> {
    const assignment = await this.assign(signal, index);
    const task = signal.tasks?.[index];
    if (assignment.active || assignment.away) {
      const holdup = await this.holdup(signal, index, assignment, {
        instance: task?.instance,
      });
      return holdup?.reason ?? null;
    }
    const there = this.#external.filter(
      (a) =>
        a.initiativeId === signal.initiativeId && this.#isThere(a.id, signal),
    );
    const able = there.filter((a) =>
      assignment.external
        ? a.id === assignment.external
        : isAble(a, assignment.oneOf),
    );
    if (able.length === 0) {
      if (assignment.oneOf && (there.length > 0 || this.activeIn(signal))) {
        const names = assignment.oneOf.join(" or ");
        return `No agent that is there can do this. It needs the capability ${names}`;
      }
      if (!this.anyActive) return null;
      return (await this.holdup(signal, index, assignment, {}))?.reason ?? null;
    }
    let first: string | null = null;
    for (const { id, initiativeId, capabilities } of able) {
      const by: ExternalClaimant = {
        external: true,
        initiativeId,
        agent: id,
        ...(capabilities ? { capabilities } : {}),
      };
      const holdup = await this.holdup(signal, index, assignment, by);
      if (!holdup) return null;
      first ??= holdup.reason;
    }
    return first;
  }

  /**
   * The step because of which a task can never start: it is not done, and nobody is going to do it.
   * Tasks that an agent holds are left alone, because that agent decides itself.
   */
  async unreachable(
    signal: Signal,
    index: number,
    visited: ReadonlySet<string> = new Set(),
  ): Promise<string | null> {
    const task = signal.tasks?.[index];
    if (!task?.source || !isTaskClaimable(task, this.#now)) return null;
    const rules = await this.#rulesOf(signal);
    for (const { id, title, done } of rules?.needsOf(task.source)
      ?.dependencies ?? []) {
      if (done) continue;
      if (visited.has(id)) return title;
      const next = this.#unfinished(signal, { kind: task.source.kind, id });
      if (!next) return title;
      const reason = await this.unreachable(
        next.signal,
        next.index,
        new Set([...visited, task.source.id]),
      );
      if (reason) return reason;
    }
    return null;
  }

  #unfinished(signal: Signal, source: TaskSource) {
    for (const other of this.#signals) {
      if (other.initiativeId !== signal.initiativeId) continue;
      const index = (other.tasks ?? []).findIndex(
        (t) =>
          !isTaskFinal(t) &&
          t.source?.kind === source.kind &&
          t.source.id === source.id,
      );
      if (index >= 0) return { signal: other, index };
    }
    return null;
  }

  /** Whether an agent still has what this task took: the project files, or a page. */
  #holds(signal: Signal, task: Task): boolean {
    const claimed = Date.parse(task.claimExpiresAt ?? "") > this.#now;
    if (task.status === "running") return claimed;
    if (!task.keepsPlace) return false;
    // An instance that waits for an answer, or that is still stopping.
    return task.instance
      ? Boolean(this.activeIn(signal)?.instances.includes(task.instance))
      : claimed;
  }

  #rulesOf(signal: Signal): Promise<InitiativeRules | null> {
    const id = signal.initiativeId ?? "";
    const known = this.#rules.get(id) ?? this.#load(signal);
    this.#rules.set(id, known);
    return known;
  }
}

const isSame = (by: Holder | Claimant, task: Task): boolean =>
  "instance" in by && by.instance
    ? task.instance === by.instance
    : Boolean(by.agent) && !task.instance && task.agent === by.agent;
