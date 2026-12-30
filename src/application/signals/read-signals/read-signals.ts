/** What is in the signals: what is unfinished, and what became of the work. */
import {
  type Comment,
  isTaskFinal,
  type OriginOverview,
  type RecordRef,
  type Signal,
  type Task,
  type TaskOrigin,
  type TaskOriginHandler,
} from "../../../model/index.ts";
import { readRecords } from "../records.ts";
import { isAwaitedBy } from "../signal-rules.ts";
import type { ReadChanges } from "./ports/changes.ts";
import type { ReadPlaybook } from "./ports/playbook.ts";
import type { ReadStore } from "./ports/store.ts";

interface SignalActivity {
  readonly comments: readonly Comment[];
  readonly signals: readonly Signal[];
}

/** Reads the activity already loaded for this initiative's snapshot. */
export const activityForImpact = {
  comments: (source: SignalActivity) => source.comments,
  signals: (source: SignalActivity) => source.signals,
};

export class ReadSignals {
  readonly #store: ReadStore;
  readonly #playbook: ReadPlaybook;
  readonly #changes: ReadChanges | undefined;

  constructor(ports: {
    readonly store: ReadStore;
    readonly playbook: ReadPlaybook;
    readonly changes?: ReadChanges | undefined;
  }) {
    this.#store = ports.store;
    this.#playbook = ports.playbook;
    this.#changes = ports.changes;
  }

  /** True if a task in this initiative continues once an agent receives this record. */
  async isAwaited(ref: RecordRef): Promise<boolean> {
    const initiativeId = await this.#store.currentInitiativeId();
    return (await this.#store.listSignals()).some(
      (s) =>
        s.initiativeId === initiativeId &&
        s.tasks.some(
          (t) =>
            isAwaitedBy(t, ref) && (t.status === "waiting" || t.answerPending),
        ),
    );
  }

  /** The series that the last task of an origin belongs to, if that task was not done. */
  async openSeries({ kind, id }: TaskOrigin): Promise<string | undefined> {
    const initiativeId = await this.#store.currentInitiativeId();
    for (const signal of (await this.#store.listSignals()).toReversed()) {
      if (signal.initiativeId !== initiativeId) continue;
      const task = signal.tasks.find(
        (t) => t.origin?.kind === kind && t.origin.id === id,
      );
      if (!task) continue;
      return task.status === "done" ? undefined : task.series;
    }
    return undefined;
  }

  /** Ids of the origins of this kind, in this initiative, that still have an unfinished task. */
  async unfinishedOrigins(kind: string): Promise<readonly string[]> {
    const initiativeId = await this.#store.currentInitiativeId();
    return (await this.#store.listSignals()).flatMap((s) =>
      s.initiativeId === initiativeId
        ? s.tasks.flatMap((t) =>
            t.origin?.kind === kind && !isTaskFinal(t) ? [t.origin.id] : [],
          )
        : [],
    );
  }

  /** Why nobody waits for an answer for these tasks any longer, or null if they still wait. */
  async whyGone(taskIds: readonly string[]): Promise<string | null> {
    const tasks = (await this.#store.listSignals())
      .flatMap((s) => s.tasks)
      .filter((t) => taskIds.includes(t.id));
    if (tasks.some((t) => t.status === "waiting" || t.status === "ready")) {
      return null;
    }
    return (
      tasks.find((t) => t.status === "closed")?.summary ??
      "Another agent has this task now."
    );
  }

  /** The origins of a kind that agents can read about, or of all kinds, in this initiative. */
  async overview(kind?: string): Promise<readonly OriginOverview[]> {
    const initiativeId = await this.#store.currentInitiativeId();
    const running = new Set(
      (await this.#store.listSignals())
        .filter((s) => s.initiativeId === initiativeId)
        .flatMap((s) => s.tasks)
        .filter((t) => t.status === "running" && t.origin)
        .map((t) => `${t.origin?.kind} ${t.origin?.id}`),
    );
    const playbook = await this.#playbook.currentPlaybook();
    const records = await readRecords(this.#store);
    return (playbook?.taskOrigins ?? [])
      .filter((h) => !kind || h.kind === kind)
      .flatMap((h) =>
        (h.overview?.(records) ?? []).map((s) => ({
          ...withShown(h, s),
          ...(running.has(`${h.kind} ${s.id}`) ? { status: "running" } : {}),
        })),
      );
  }

  /** The tasks of this initiative, in the order in which they were sent. */
  async listTasks(): Promise<readonly Task[]> {
    const initiativeId = await this.#store.currentInitiativeId();
    return (await this.#store.listSignals()).flatMap((s) =>
      s.initiativeId === initiativeId ? s.tasks : [],
    );
  }

  /** What others did or do, for the origins that agents can read about. */
  listOriginOverview(): Promise<readonly OriginOverview[]> {
    return this.#store.readTogether(() => this.overview());
  }

  /** The changes of an origin, or of one file, page, or record. Null if they are not here. */
  async readOriginChanges(
    origin: OriginOverview,
    only?: string,
  ): Promise<string | null> {
    const taskId = origin.result?.taskId;
    return (taskId && (await this.#changes?.read(taskId, only))) ?? null;
  }

  /** The ids of the tasks of all initiatives that are not finished, failed, or withdrawn. */
  async listUnfinishedTasks(): Promise<ReadonlySet<string>> {
    const signals = await this.#store.listSignals();
    return new Set(
      signals.flatMap((s) =>
        s.tasks.filter((t) => !isTaskFinal(t)).map((t) => t.id),
      ),
    );
  }
}

function withShown(
  handler: TaskOriginHandler,
  origin: OriginOverview,
): OriginOverview {
  const { result } = origin;
  const shown = (handler.resultFields ?? []).flatMap((field) => {
    const value = result?.resultFields?.[field.name];
    return value === undefined ? [] : (field.show?.(value) ?? []);
  });
  return result && shown.length > 0
    ? { ...origin, result: { ...result, shown } }
    : origin;
}
