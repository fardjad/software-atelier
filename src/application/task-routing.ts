/** Decides which agent gets a task, and why a task still has to wait. Changes nothing. */

import {
  type ActiveAgents,
  type AgentCatalog,
  autoAgentFor,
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

/** Who asks for work. Without an agent, it is a listener that the user runs. */
export interface Claimant {
  readonly agent: string;
  readonly instance: string;
  readonly initiativeId: string;
  /** Only replies in these threads, because the instance still has their context. */
  readonly threads?: readonly string[];
  /** Another instance still has the context of these threads. */
  readonly notThreads?: readonly string[];
}

export interface Assignment {
  /** The built-in agent that handles the task, or null if none can. */
  readonly agent: string | null;
  /** Whether that agent runs now. If not, a listener of the user gets the task. */
  readonly active: boolean;
  /** Whether the task has the project files for itself from the start. */
  readonly editsProjectFiles: boolean;
  readonly needs: TaskNeeds | null;
}

export interface Holdup {
  readonly kind:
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
  readonly #now: number;
  readonly #load: (signal: Signal) => Promise<InitiativeRules | null>;
  readonly #rules = new Map<string, Promise<InitiativeRules | null>>();

  constructor(input: {
    readonly signals: readonly Signal[];
    readonly active: Readonly<Record<string, ActiveAgents>>;
    readonly load: (signal: Signal) => Promise<InitiativeRules | null>;
    readonly now?: number;
  }) {
    this.#signals = input.signals;
    this.#now = input.now ?? Date.now();
    this.#load = input.load;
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
    const none = { agent: null, active: false, editsProjectFiles: true };
    if (!item || !rules) return { ...none, needs: null };
    if (item.forExternalAgent && !item.agent) return { ...none, needs: null };
    const { catalog } = rules;
    const source = taskSourceOf(item);
    const needs = source ? rules.needsOf(source) : null;
    const running = new Set(this.activeIn(signal)?.agents.map((a) => a.id));

    // The capability is read now, because the plan may have changed since the step was sent.
    const able = catalog.agents.filter(
      (a) => needs?.capability && a.capabilities.includes(needs.capability),
    );
    const agent =
      item.agent ??
      (needs
        ? (able.find((a) => running.has(a.id)) ?? able[0])?.id
        : (this.#threadAgent(signal, item, running) ??
          autoAgentFor(
            catalog,
            item.autoRule && catalog.auto[item.autoRule]
              ? item.autoRule
              : item.action,
          )));
    const definition = catalog.agents.find((a) => a.id === agent);
    if (!definition) return { ...none, needs };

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
    };
  }

  /** The agent that handled the thread last. It knows it best, even if its context is gone. */
  #threadAgent(
    signal: Signal,
    item: SignalItem,
    running: ReadonlySet<string>,
  ): string | undefined {
    if (!item.thread) return undefined;
    let last: { readonly agent?: string | undefined } = item.thread;
    for (const { item: other, task } of this.#tasksIn(signal, item.thread.id)) {
      if (other !== item && task.claimId) last = { agent: task.agent };
    }
    return last.agent && running.has(last.agent) ? last.agent : undefined;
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
    by: Claimant | undefined,
  ): Promise<boolean> {
    const task = signal.tasks?.[index];
    if (!task || !isTaskClaimable(task, this.#now)) return false;
    if (!by && !this.anyActive) return true;
    if (by && signal.initiativeId !== by.initiativeId) return false;
    // The instance that asked still has the context, so nobody else gets the answer.
    if (
      task.answerPending &&
      task.instance &&
      task.instance !== by?.instance &&
      this.activeIn(signal)?.instances.includes(task.instance)
    ) {
      return false;
    }
    const assignment = await this.assign(signal, index);
    if (by) {
      if (!assignment.active || assignment.agent !== by.agent) return false;
    } else if (assignment.active) {
      return false;
    }
    return !(await this.holdup(signal, index, assignment, by?.instance));
  }

  /** Why a task cannot start yet, or null if it can. */
  async holdup(
    signal: Signal,
    index: number,
    assignment: Assignment,
    instance?: string,
  ): Promise<Holdup | null> {
    const entry = this.activeIn(signal);
    const missing = entry?.agents.find(
      (a) => a.id === assignment.agent,
    )?.problem;
    if (missing) return { kind: "model", reason: missing };

    // Without a controller, an agent gets a whole plan and follows the order itself.
    const first =
      entry && assignment.needs?.dependencies.find((d) => !d.done)?.title;
    if (first) return { kind: "dependency", reason: `After "${first}"` };

    const item = signal.items[index];
    if (entry && item?.thread) {
      for (const other of this.#tasksIn(signal, item.thread.id)) {
        // Comments that were sent together go to one instance, in their order.
        if (other.signal.id === signal.id) break;
        if (isTaskFinal(other.task)) continue;
        if (instance && other.task.instance === instance) continue;
        const waits =
          other.task.status === "waiting"
            ? ", which waits for your answer"
            : "";
        const reason = `After your earlier comment in this thread${waits}`;
        return { kind: "thread", reason };
      }
    }

    const artifact = artifactOf(item);
    const editsFiles = !assignment.active || assignment.editsProjectFiles;
    for (const other of this.#signals) {
      for (const [i, task] of (other.tasks ?? []).entries()) {
        if (!this.#holds(other, task)) continue;
        // Another initiative can have an instance of the same name.
        const here = other.initiativeId === signal.initiativeId;
        if (instance && here && task.instance === instance) continue;
        const item = other.items[i];
        const waits =
          task.status === "waiting" ? ", which waits for your answer" : "";
        if (editsFiles && (task.editsProjectFiles || !task.agent)) {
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
