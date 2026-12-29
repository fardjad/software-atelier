/** Decides which agent gets a task, and why a task still has to wait. Changes nothing. */

import {
  type ActiveAgents,
  autoRoleFor,
  type ExternalAgent,
  externalAgentStatus,
  isAble,
  isTaskClaimable,
  isTaskFinal,
  type NewTask,
  type RoleCatalog,
  type Signal,
  type Task,
  type TaskNeeds,
  type TaskOrigin,
} from "../model/index.ts";
import { threadOf } from "./threads.ts";

/** Optional warm-context affinity filter for claiming compatible tasks in the same series. */
export interface TaskAffinity {
  readonly series: string;
  readonly contextGroup?: string;
  readonly afterOriginId?: string;
}

/** An instance of a built-in agent that asks for work. */
export interface InstanceClaimant {
  readonly agent: string;
  readonly instance: string;
  readonly initiativeId: string;
  /** Only replies in these threads, because the instance still has their context. */
  readonly threads?: readonly string[];
  /** Another instance still has the context of these threads. */
  readonly notThreads?: readonly string[];
  /** Only tasks compatible with an idle instance's warm context. */
  readonly affinity?: TaskAffinity;
}

/** An agent of the user that asks for work with its listener. */
export interface ExternalClaimant {
  readonly external: true;
  readonly initiativeId: string;
  readonly agent: string;
  /** Without them, it takes all roles. */
  readonly roles?: readonly string[];
}

export type Claimant = InstanceClaimant | ExternalClaimant;

/** Who has something or wants it. An agent never has to wait for itself. */
interface Holder {
  readonly agent?: string | undefined;
  readonly instance?: string | undefined;
}

export interface Assignment {
  /** The role that handles the task in Atelier itself, or null if none can. */
  readonly agent: string | null;
  /** Whether that role runs now. */
  readonly active: boolean;
  /** The only external agent that gets the task. The user chose it, or it had the thread before. */
  readonly external?: string;
  /** An external agent needs this role. Null means that any agent can do it. */
  readonly role: string | null;
  /** The user chose this agent, and it is not there. The task waits for it. */
  readonly away?: string;
  /** Whether the task has the project files for itself from the start. */
  readonly editsProjectFiles: boolean;
  /** Whether the role for the work requires a fresh context. */
  readonly freshContext: boolean;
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

interface WaitReason {
  readonly reason: string;
  readonly missingRole?: string;
}

const waitReason = (reason: string | null | undefined): WaitReason | null =>
  reason ? { reason } : null;

export interface InitiativeRules {
  readonly catalog: RoleCatalog;
  readonly needsOf: (origin: TaskOrigin) => TaskNeeds | null;
}

export const nameOf = ({ target, message }: NewTask): string =>
  target?.label ?? message.split("\n")[0]?.slice(0, 60) ?? "a task";

const SCREEN_TARGETS: ReadonlySet<string> = new Set([
  "section",
  "view",
  "ui-element",
  "screen-region",
  "text-selection",
]);

/** The page or record that a task is about, if that is known before it starts. */
export function artifactOf({ action, target }: NewTask): string | null {
  // A Self-Dev comment is about the screen and not about the page on it.
  if (!target || action === "self-dev-edit") return null;
  const page =
    target.textSelection?.pageSlug ?? (target.kind === "page" && target.id);
  if (page) return `page:${page}`;
  // A contributed target can name its enclosing artifact just like a screen target.
  return (
    target.artifactId ??
    (SCREEN_TARGETS.has(target.kind) ? null : `${target.kind}:${target.id}`)
  );
}

/** Whether a task is about this page or record, or changed it along the way. */
export function touches(artifact: string, task: Task): boolean {
  if (artifactOf(task) === artifact) return true;
  if (artifact.startsWith("page:") || artifact.startsWith("record:")) {
    return task.changed?.includes(artifact) ?? false;
  }
  // Legacy contributed targets may name a record by id alone.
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
    /** The ids of those on the current branch. */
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
    return this.#active[signal.initiativeId];
  }

  async assign(signal: Signal, task: Task): Promise<Assignment> {
    const rules = await this.#rulesOf(signal);
    const none = {
      agent: null,
      active: false,
      editsProjectFiles: true,
      freshContext: false,
      role: null,
      needs: null,
    };
    if (!rules) return none;
    if (task.forExternalAgent && !task.chosenAgent) return none;
    const { catalog } = rules;
    const needs = task.origin ? rules.needsOf(task.origin) : null;
    const running = new Set(this.activeIn(signal)?.roles.map((a) => a.id));

    // The agent that asked still knows what the answer is for.
    const asked = this.askerOf(signal, task);
    if (asked && !task.instance) {
      return { ...none, needs, external: asked };
    }

    const chosen = asked ?? task.chosenAgent;
    if (chosen && !catalog.roles.some((a) => a.id === chosen)) {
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
    const last = chosen ? undefined : this.#lastInThread(signal, task);
    if (last && !needs && !running.has(last) && this.#isThere(last, signal)) {
      return { ...none, external: last };
    }

    // The origin can change which role the task needs after the task is sent.
    const agent =
      chosen ??
      (needs
        ? needs.role
        : ((last && running.has(last) ? last : undefined) ??
          autoRoleFor(
            catalog,
            task.autoRule && catalog.auto[task.autoRule]
              ? task.autoRule
              : task.action,
          )));
    const definition = catalog.roles.find((r) => r.id === agent);
    const role = (needs ? needs.role : definition?.id) ?? null;
    if (!definition) return { ...none, needs, role };

    // Choosing another agent does not change what the work itself requires.
    const work = catalog.roles.find((r) => r.id === role);
    return {
      agent: definition.id,
      active: running.has(definition.id),
      editsProjectFiles: work?.editsProjectFiles ?? true,
      freshContext: work?.freshContext ?? false,
      needs,
      role,
      ...(chosen && !running.has(chosen)
        ? { away: `the ${definition.name}, which does not run` }
        : {}),
    };
  }

  /** The agent that asked the awaited record of an answered task, as long as it is there. */
  askerOf(signal: Signal, task: Task): string | undefined {
    if (!task.answerPending || !task.agent) return undefined;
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
  #lastInThread(signal: Signal, own: Task): string | undefined {
    if (!own.thread) return undefined;
    let last: { readonly agent?: string | undefined } = own.thread;
    for (const { task } of this.#tasksIn(signal, own.thread.id)) {
      if (task.id !== own.id && task.claimId) last = { agent: task.agent };
    }
    return last.agent;
  }

  /** The tasks of a thread, in the order in which they were sent. */
  *#tasksIn({ initiativeId }: Signal, thread: string) {
    for (const signal of this.#signals) {
      if (signal.initiativeId !== initiativeId) continue;
      for (const task of signal.tasks) {
        if (threadOf(task) === thread) yield { signal, task };
      }
    }
  }

  /** Whether this claimant gets the task now. */
  async mayTake(
    signal: Signal,
    task: Task,
    /** Without one, it is an agent that can do everything and has no name. */
    by: Claimant | undefined,
    visited: ReadonlySet<string> = new Set(),
  ): Promise<boolean> {
    if (!isTaskClaimable(task, this.#now)) return false;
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
    const assignment = await this.assign(signal, task);
    if (instance) {
      if (!assignment.active || assignment.agent !== instance.agent)
        return false;
    } else if (assignment.active) {
      return false;
    } else if (assignment.external) {
      if (assignment.external !== by?.agent) return false;
    } else if (assignment.away || !isAble(external ?? {}, assignment.role)) {
      return false;
    }
    if (!by && !this.anyActive) return true;
    return !(await this.holdup(signal, task, assignment, by ?? {}, visited));
  }

  /** Why a task cannot start yet, or null if it can. */
  async holdup(
    signal: Signal,
    task: Task,
    assignment: Assignment,
    by: Holder | Claimant = {},
    visited: ReadonlySet<string> = new Set(),
  ): Promise<Holdup | null> {
    const entry = this.activeIn(signal);
    const { away, external } = assignment;
    if (away && !(external && external === by.agent)) {
      return { kind: "agent", reason: `Waits for ${away}` };
    }
    const missing = entry?.roles.find(
      (a) => a.id === assignment.agent,
    )?.problem;
    if (missing) return { kind: "model", reason: missing };

    for (const { id, title, done } of assignment.needs?.dependencies ?? []) {
      if (done) continue;
      // Without a controller, an agent that gets several tasks follows their dependencies itself.
      const own =
        !entry && (await this.#getsToo(signal, task, id, by, visited));
      if (!own) return { kind: "dependency", reason: `After "${title}"` };
    }

    if (task.thread) {
      for (const other of this.#tasksIn(signal, task.thread.id)) {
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

    const artifact = artifactOf(task);
    const editsFiles =
      "external" in by
        ? await this.editsAsExternal(signal, assignment, by)
        : !assignment.active || assignment.editsProjectFiles;
    for (const other of this.#signals) {
      for (const held of other.tasks) {
        if (!this.#holds(other, held)) continue;
        // Another initiative can have an agent of the same name.
        const here = other.initiativeId === signal.initiativeId;
        if (here && isSame(by, held)) continue;
        const waits =
          held.status === "waiting" ? ", which waits for your answer" : "";
        const hasFiles =
          held.editsProjectFiles ||
          (!held.instance && !held.leavesProjectFiles);
        if (editsFiles && hasFiles) {
          return {
            kind: "project-files",
            reason: `Project files are in use by "${nameOf(held)}"${waits}`,
          };
        }
        if (artifact && here && touches(artifact, held)) {
          return {
            kind: "artifact",
            reason: `Another agent is changing the same page or record for "${nameOf(held)}"${waits}`,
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
    { roles }: ExternalClaimant,
  ): Promise<boolean> {
    const rules = await this.#rulesOf(signal);
    const edits = (id: string) =>
      rules?.catalog.roles.find((r) => r.id === id)?.editsProjectFiles ?? true;
    if (needs?.role) return edits(needs.role);
    return roles?.some(edits) ?? true;
  }

  /** Whether this agent also has the task for a dependency, or gets it now. */
  async #getsToo(
    signal: Signal,
    own: Task,
    dependencyId: string,
    by: Holder | Claimant,
    visited: ReadonlySet<string>,
  ): Promise<boolean> {
    const kind = own.origin?.kind;
    // Nobody is going to do it. `unreachable` closes the task.
    const next = kind && this.#unfinished(signal, { kind, id: dependencyId });
    if (!next || visited.has(dependencyId)) return true;
    if (isSame(by, next.task)) return true;
    return this.mayTake(
      next.signal,
      next.task,
      "external" in by ? by : undefined,
      new Set([...visited, dependencyId]),
    );
  }

  /**
   * Why a task cannot start yet, for the user. If external agents could do it, it only waits if it
   * does for each of them.
   */
  async reasonToWait(signal: Signal, task: Task): Promise<WaitReason | null> {
    const assignment = await this.assign(signal, task);
    if (assignment.active || assignment.away) {
      const holdup = await this.holdup(signal, task, assignment, {
        instance: task.instance,
      });
      return waitReason(holdup?.reason);
    }
    const there = this.#external.filter(
      (a) =>
        a.initiativeId === signal.initiativeId && this.#isThere(a.id, signal),
    );
    const able = there.filter((a) =>
      assignment.external
        ? a.id === assignment.external
        : isAble(a, assignment.role),
    );
    if (able.length === 0) {
      if (assignment.role && (there.length > 0 || this.activeIn(signal))) {
        return {
          reason: `No agent with the role ${assignment.role} is there`,
          missingRole: assignment.role,
        };
      }
      if (!this.anyActive) return null;
      return waitReason(
        (await this.holdup(signal, task, assignment, {}))?.reason,
      );
    }
    let first: string | null = null;
    for (const { id, initiativeId, roles } of able) {
      const by: ExternalClaimant = {
        external: true,
        initiativeId,
        agent: id,
        ...(roles ? { roles } : {}),
      };
      const holdup = await this.holdup(signal, task, assignment, by);
      if (!holdup) return null;
      first ??= holdup.reason;
    }
    return waitReason(first);
  }

  /**
   * The step because of which a task can never start: it is not done, and nobody is going to do it.
   * Tasks that an agent holds are left alone, because that agent decides itself.
   */
  async unreachable(
    signal: Signal,
    task: Task,
    visited: ReadonlySet<string> = new Set(),
  ): Promise<string | null> {
    if (!task.origin || !isTaskClaimable(task, this.#now)) return null;
    const rules = await this.#rulesOf(signal);
    for (const { id, title, done } of rules?.needsOf(task.origin)
      ?.dependencies ?? []) {
      if (done) continue;
      if (visited.has(id)) return title;
      const next = this.#unfinished(signal, { kind: task.origin.kind, id });
      if (!next) return title;
      const reason = await this.unreachable(
        next.signal,
        next.task,
        new Set([...visited, task.origin.id]),
      );
      if (reason) return reason;
    }
    return null;
  }

  #unfinished(signal: Signal, origin: TaskOrigin) {
    for (const other of this.#signals) {
      if (other.initiativeId !== signal.initiativeId) continue;
      const task = other.tasks.find(
        (t) =>
          !isTaskFinal(t) &&
          t.origin?.kind === origin.kind &&
          t.origin.id === origin.id,
      );
      if (task) return { signal: other, task };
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
    const id = signal.initiativeId;
    const known = this.#rules.get(id) ?? this.#load(signal);
    this.#rules.set(id, known);
    return known;
  }
}

const isSame = (by: Holder | Claimant, task: Task): boolean =>
  "instance" in by && by.instance
    ? task.instance === by.instance
    : Boolean(by.agent) && !task.instance && task.agent === by.agent;
