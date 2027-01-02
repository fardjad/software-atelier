/** The built-in agents that run, and the places that their instances keep. */
import type { ActiveAgents, Signal, Task } from "../../../model/index.ts";
import { leaveFiles } from "../hold-project-files/hold-project-files.ts";
import type { InstanceProjectFiles } from "./ports/files.ts";
import type { InstanceHost } from "./ports/host.ts";
import type { InstanceStore } from "./ports/store.ts";

/** Long enough for a short restart of the server. */
const ACTIVE_AGENTS_TTL_MS = 60_000;

/** Ends the places that instances keep for tasks that no longer run. */
export function freeKeptPlaces(
  signals: Signal[],
  which: (task: Task) => boolean,
): void {
  for (const [i, signal] of signals.entries()) {
    if (!signal.tasks.some((t) => t.keepsPlace && which(t))) continue;
    signals[i] = {
      ...signal,
      tasks: signal.tasks.map((task) => {
        if (!which(task)) return task;
        const { keepsPlace: _keepsPlace, ...rest } = task;
        return rest;
      }),
    };
  }
}

export class ManageInstances {
  readonly #store: InstanceStore;
  readonly #host: InstanceHost;
  readonly #files: InstanceProjectFiles;

  constructor(ports: {
    readonly store: InstanceStore;
    readonly host: InstanceHost;
    readonly files: InstanceProjectFiles;
  }) {
    this.#store = ports.store;
    this.#host = ports.host;
    this.#files = ports.files;
  }

  /**
   * Saves which built-in agents run for an initiative. This has to be repeated before `ttlMs` is
   * over. Null means that they stopped.
   */
  async setActiveAgents(
    localName: string,
    active: Omit<ActiveAgents, "expiresAt"> | null,
    ttlMs: number = ACTIVE_AGENTS_TTL_MS,
  ): Promise<void> {
    await this.#store.runExclusive(() =>
      this.#saveActive(localName, active, ttlMs),
    );
  }

  /**
   * The controller that saved the active agents is gone. If it may come back, they count until the
   * time that it gave is over. Changes nothing if another one has saved its agents since.
   */
  async leaveActiveAgents(
    localName: string,
    controllerId: string,
    mayComeBack: boolean,
  ): Promise<void> {
    // One step, or it could replace what another controller saves in between.
    await this.#store.runExclusive(async () => {
      const active = await this.#store.getActiveAgentsOf(localName);
      if (active?.controllerId !== controllerId) return;
      const { expiresAt, controllerId: _gone, ...rest } = active;
      await this.#saveActive(
        localName,
        mayComeBack ? rest : null,
        Math.max(0, Date.parse(expiresAt) - Date.now()),
      );
    });
  }

  async #saveActive(
    localName: string,
    active: Omit<ActiveAgents, "expiresAt"> | null,
    ttlMs: number,
  ): Promise<void> {
    const before = await this.#store.getActiveAgentsOf(localName);
    const expiresAt = new Date(Date.now() + ttlMs).toISOString();
    await this.#store.saveActiveAgents(
      localName,
      active && { ...active, expiresAt },
    );
    const same =
      before &&
      active &&
      Date.parse(before.expiresAt) > Date.now() &&
      Bun.deepEquals(
        [before.roles, before.instances],
        [active.roles, active.instances],
      );
    if (!same && (before || active)) this.#host.notify("signal-updated");
  }

  /** Call this when an instance has stopped working on tasks that no longer run. */
  async freePlaces(taskIds: readonly string[]): Promise<void> {
    const withdrawn = (await this.#store.listSignals())
      .flatMap((s) => s.tasks)
      .find((t) => taskIds.includes(t.id) && t.keepsPlace && !t.leftFiles);
    const left =
      withdrawn?.editsProjectFiles && withdrawn.claimId
        ? await this.#files.leftFiles(withdrawn.claimId)
        : [];
    await this.#store.runExclusive(async () => {
      const signals = [...(await this.#store.listSignals())];
      leaveFiles(signals, withdrawn ? [withdrawn.id] : [], left);
      freeKeptPlaces(signals, (t) => taskIds.includes(t.id));
      await this.#store.saveSignals(signals);
      this.#host.notify("signal-updated");
    });
  }

  /**
   * Call this when a new controller starts. Its instances can have the names of earlier ones, which
   * are gone together with their context and their places.
   */
  async forgetInstances(initiativeId: string): Promise<void> {
    const isOld = (s: Signal, t: Task) =>
      s.initiativeId === initiativeId &&
      t.instance !== undefined &&
      (t.keepsPlace || t.answerPending || t.status === "waiting");
    await this.#store.runExclusive(async () => {
      const signals = await this.#store.listSignals();
      if (!signals.some((s) => s.tasks.some((t) => isOld(s, t)))) return;
      await this.#store.saveSignals(
        signals.map((s) => ({
          ...s,
          tasks: s.tasks.map((t) => {
            if (!isOld(s, t)) return t;
            const { keepsPlace: _place, instance: _gone, ...rest } = t;
            return rest;
          }),
        })),
      );
      this.#host.notify("signal-updated");
    });
  }

  getActiveAgents(): Promise<Readonly<Record<string, ActiveAgents>>> {
    return this.#store.getActiveAgents();
  }

  /** Those of an initiative that can be on another branch now. */
  getActiveAgentsOf(localName: string): Promise<ActiveAgents | null> {
    return this.#store.getActiveAgentsOf(localName);
  }
}
