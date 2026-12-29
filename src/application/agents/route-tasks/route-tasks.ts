/** Which agent gets which task, and why tasks wait. */
import {
  isTaskClaimable,
  type Signal,
  type TaskOrigin,
} from "../../../model/index.ts";
import {
  type Claimant,
  describeTask,
  readRecords,
} from "../../signals/index.ts";
import type { RouteHost } from "./ports/host.ts";
import type { RouteStore } from "./ports/store.ts";
import { TaskRouting } from "./routing.ts";

export interface WaitingTask {
  readonly id: string;
  readonly agent: string;
  readonly title: string;
  /** The kind of its origin. */
  readonly origin: string;
  readonly status: "ready" | "waiting";
  /** Why it cannot start yet, even if an instance is free. */
  readonly reason?: string;
}

export class RouteTasks {
  readonly #store: RouteStore;
  readonly #host: RouteHost;

  constructor(ports: {
    readonly store: RouteStore;
    readonly host: RouteHost;
  }) {
    this.#store = ports.store;
    this.#host = ports.host;
  }

  /** The routing for these signals, with the agents that are there now. */
  async of(
    signals: readonly Signal[],
    now: number = Date.now(),
  ): Promise<TaskRouting> {
    return new TaskRouting({
      signals,
      now,
      active: await this.#store.getActiveAgents(),
      external: await this.#store.getExternalAgents(),
      load: (signal) =>
        this.#host
          .inInitiative(signal.initiativeId, async () => {
            const playbook = await this.#host.currentPlaybook();
            if (!playbook) return null;
            const handlers = playbook.taskOrigins?.filter((h) => h.needs) ?? [];
            const records =
              handlers.length > 0 ? await readRecords(this.#store) : {};
            return {
              catalog: await this.#host.roles(),
              needsOf: (origin: TaskOrigin) =>
                handlers
                  .find((h) => h.kind === origin.kind)
                  ?.needs?.(origin.id, records) ?? null,
            };
          })
          .catch(() => null), // The initiative is on another branch.
    });
  }

  /** The user can change what an external agent does, also while its listener runs. */
  async asSaved(by: Claimant | undefined): Promise<Claimant | undefined> {
    if (!by || !("external" in by)) return by;
    const saved = (await this.#store.getExternalAgents()).find(
      (a) => a.id === by.agent && a.initiativeId === by.initiativeId,
    );
    if (!saved) return by;
    const { roles: _said, ...rest } = by;
    return {
      ...rest,
      ...(saved.roles ? { roles: saved.roles } : {}),
    };
  }

  /** Tasks of this initiative that wait for a built-in agent, in the order in which they were sent. */
  async waitingForAgents(): Promise<readonly WaitingTask[]> {
    const signals = await this.#store.listSignals();
    const routing = await this.of(signals);
    const initiativeId = await this.#store.currentInitiativeId();
    const found: WaitingTask[] = [];
    for (const signal of signals) {
      if (signal.initiativeId !== initiativeId) continue;
      for (const task of signal.tasks) {
        if (task.status !== "ready" && task.status !== "waiting") continue;
        const assignment = await routing.assign(signal, task);
        if (!assignment.agent || !assignment.active) continue;
        const holdup =
          task.status === "ready"
            ? await routing.holdup(signal, task, assignment, {
                instance: task.instance,
              })
            : null;
        found.push({
          id: task.id,
          agent: assignment.agent,
          status: task.status,
          ...describeTask(task),
          ...(holdup ? { reason: holdup.reason } : {}),
        });
      }
    }
    return found;
  }

  /** Why tasks of this initiative cannot start yet. */
  async holdups(): Promise<{
    readonly taskHoldups?: Readonly<Record<string, string>>;
    readonly taskMissingRoles?: Readonly<Record<string, string>>;
  }> {
    const signals = await this.#store.listSignals();
    const routing = await this.of(signals);
    const initiativeId = await this.#store.currentInitiativeId();
    const reasons: Record<string, string> = {};
    const roles: Record<string, string> = {};
    for (const signal of signals) {
      if (signal.initiativeId !== initiativeId) continue;
      for (const task of signal.tasks) {
        if (!isTaskClaimable(task, Date.now())) continue;
        const reason = await routing.reasonToWait(signal, task);
        if (!reason) continue;
        reasons[task.id] = reason.reason;
        if (reason.missingRole) roles[task.id] = reason.missingRole;
      }
    }
    return {
      ...(Object.keys(reasons).length ? { taskHoldups: reasons } : {}),
      ...(Object.keys(roles).length ? { taskMissingRoles: roles } : {}),
    };
  }
}
