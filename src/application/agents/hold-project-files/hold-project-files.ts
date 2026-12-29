/** The project files, which only one agent changes at a time. */
import {
  type Signal,
  type Task,
  type TaskDelivery,
  withTasks,
} from "../../../model/index.ts";
import {
  expiredEdits,
  holdsClaim,
  MAX_LISTED_FILES,
} from "../../signals/index.ts";
import type { ProjectChanges } from "./ports/changes.ts";
import type { ProjectFilesHost } from "./ports/host.ts";
import type { ProjectFilesRouting } from "./ports/routing.ts";
import type { ProjectFilesStore } from "./ports/store.ts";

/** Work that was claimed, as far as it matters for the project files. */
interface ClaimedWork {
  readonly signal: Signal;
  readonly claimId: string;
  readonly tasks: readonly TaskDelivery[];
  readonly expired?: readonly {
    readonly claimId: string;
    readonly initiativeId: string;
  }[];
}

/** Remembers what an agent left behind in the project, for the next one that edits it. */
export function leaveFiles(
  signals: Signal[],
  taskIds: readonly string[],
  files: readonly string[],
): void {
  if (files.length === 0) return;
  for (const [i, signal] of signals.entries()) {
    if (!signal.tasks.some((t) => taskIds.includes(t.id))) continue;
    signals[i] = {
      ...signal,
      tasks: signal.tasks.map((t) =>
        taskIds.includes(t.id) && t.editsProjectFiles
          ? { ...t, leftFiles: files.slice(0, MAX_LISTED_FILES) }
          : t,
      ),
    };
  }
}

export class HoldProjectFiles {
  readonly #store: ProjectFilesStore;
  readonly #host: ProjectFilesHost;
  readonly #routing: ProjectFilesRouting;
  readonly #changes: ProjectChanges | undefined;

  constructor(ports: {
    readonly store: ProjectFilesStore;
    readonly host: ProjectFilesHost;
    readonly routing: ProjectFilesRouting;
    readonly changes?: ProjectChanges | undefined;
  }) {
    this.#store = ports.store;
    this.#host = ports.host;
    this.#routing = ports.routing;
    this.#changes = ports.changes;
  }

  /** The project files that changed under a claim which did not end with a result. */
  async leftFiles(
    claimId: string,
    initiativeId?: string,
  ): Promise<readonly string[]> {
    const signals = await this.#store.listSignals();
    const own = signals.find((s) =>
      s.tasks.some((t) => t.claimId === claimId && t.editsProjectFiles),
    );
    const id = initiativeId ?? own?.initiativeId;
    if (!id) return [];
    const detected = await this.#changes?.detect(claimId, id);
    return detected?.changes.files.slice(0, MAX_LISTED_FILES) ?? [];
  }

  /** What earlier agents left behind. Each next task hears about it once, a second attempt always. */
  async takeLeftFiles(work: ClaimedWork): Promise<string | undefined> {
    const files = new Set<string>();
    for (const { claimId, initiativeId } of work.expired ?? []) {
      for (const f of await this.leftFiles(claimId, initiativeId)) files.add(f);
    }
    await this.#store.runExclusive(async () => {
      const own = work.tasks.map((t) => t.id);
      const origins = work.tasks.map((t) => t.origin);
      const signals = [...(await this.#store.listSignals())];
      let found = false;
      for (const [i, signal] of signals.entries()) {
        const tasks = signal.tasks.map((task): Task => {
          const { leftFiles, ...rest } = task;
          if (!leftFiles) return task;
          const again =
            own.includes(task.id) ||
            (signal.initiativeId === work.signal.initiativeId &&
              origins.some(
                (s) =>
                  s && s.kind === task.origin?.kind && s.id === task.origin.id,
              ));
          if (task.leftFilesTold && !again) return task;
          for (const f of leftFiles) files.add(f);
          found = true;
          return own.includes(task.id)
            ? rest
            : { ...task, leftFilesTold: true };
        });
        signals[i] = { ...signal, tasks };
      }
      if (found) await this.#store.saveSignals(signals);
    });
    if (files.size === 0) return undefined;
    return [
      "An earlier task ended before it was done. It left changes in these files of the project, and nothing was reverted. Look at them before you edit.",
      ...[...files].slice(0, MAX_LISTED_FILES).map((f) => `- ${f}`),
    ].join("\n");
  }

  /**
   * Takes the project files for a claim that did not start with them, or gives them back.
   * Returns why it cannot have them yet, or null.
   */
  async setProjectPlace(
    claimId: string,
    take: boolean,
  ): Promise<string | null> {
    return this.#store.runExclusive(async () => {
      const signals = [...(await this.#store.listSignals())];
      const held = signals.find((s) => holdsClaim(s, claimId));
      const own = held?.tasks.find(
        (t) => t.claimId === claimId && t.status === "running",
      );
      if (!held || !own) {
        throw new Error(`Claim "${claimId}" is no longer valid.`);
      }
      if (take) {
        const routing = await this.#routing.of(signals);
        const holdup = await routing.holdup(
          held,
          own,
          {
            agent: null,
            active: false,
            editsProjectFiles: true,
            freshContext: false,
            role: null,
            needs: null,
          },
          { instance: own.instance },
        );
        if (holdup?.kind === "project-files") return holdup.reason;
      }
      for (const [i, signal] of signals.entries()) {
        if (!holdsClaim(signal, claimId)) continue;
        const tasks = signal.tasks.map((task): Task => {
          if (task.claimId !== claimId || task.status !== "running")
            return task;
          const { editsProjectFiles: _editsProjectFiles, ...rest } = task;
          return take ? { ...rest, editsProjectFiles: true } : rest;
        });
        signals[i] = withTasks(signal, tasks);
      }
      await this.#store.saveSignals(signals);
      this.#host.notify("signal-updated");
      return null;
    });
  }

  /**
   * Takes the project files at the first change, for a task that did not start with them. `wait`
   * says who has them. `note` is what the agent has to know before it changes something.
   */
  async takeProjectFiles(claimId: string): Promise<{
    readonly wait?: string;
    readonly note?: string;
    /** Set if the claim has them already. */
    readonly had?: true;
  }> {
    const signals = await this.#store.listSignals();
    const signal = signals.find((s) => holdsClaim(s, claimId));
    const own = signal?.tasks.filter((t) => t.claimId === claimId) ?? [];
    if (own.some((t) => t.editsProjectFiles)) return { had: true };
    const expired = expiredEdits(signals, Date.now());
    const wait = await this.setProjectPlace(claimId, true);
    if (wait) return { wait };
    if (!signal) return {};
    const note = await this.#host.inInitiative(
      signal.initiativeId,
      async () => {
        const left = await this.takeLeftFiles({
          signal,
          claimId,
          expired,
          tasks: own,
        });
        await this.#changes?.remember(
          claimId,
          await this.#store.currentInitiativeId(),
        );
        return left;
      },
    );
    return note ? { note } : {};
  }
}
