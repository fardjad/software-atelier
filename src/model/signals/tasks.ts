import type { ActorRef, Time } from "../access/index.ts";
import type {
  CollectionRecord,
  CollectionRecordsMap,
  Iteration,
  Page,
  PhaseId,
  RecordRef,
  SignalAction,
} from "../workspace/index.ts";
import type { CommentTarget } from "./comments.ts";
import type { InboxEntry } from "./inbox.ts";
import type { Signal, StoredSignal } from "./signals.ts";

/**
 * A task is ready until an agent claims it, and ready again when the claim expires or is
 * released. It waits while an awaited record is not settled. Done, failed, and
 * closed are final. Closed means that there is no result, because the work was withdrawn or
 * nobody tried it.
 */
export type TaskStatus =
  "ready" | "running" | "waiting" | "done" | "failed" | "closed";

/** What a task was made for. Core knows "comment". Playbooks define other kinds. */
export interface TaskOrigin {
  readonly kind: string;
  readonly id: string;
}

/** The thread of a reply: its first comment, and the built-in agent that handled it last. */
export interface TaskThread {
  readonly id: string;
  readonly agent?: string;
}

/** What has to be settled before work continues. */
interface Waiting {
  readonly waitsFor?: RecordRef | undefined;
  readonly alsoWaitsFor?: readonly RecordRef[] | undefined;
}

export const awaitedRecords = (waiting: Waiting): readonly RecordRef[] => [
  ...(waiting.waitsFor ? [waiting.waitsFor] : []),
  ...(waiting.alsoWaitsFor ?? []),
];

/** The fields that store what something waits for. The first record has a field of its own. */
export const waitingFor = (
  refs: readonly RecordRef[],
): {
  readonly waitsFor?: RecordRef;
  readonly alsoWaitsFor?: readonly RecordRef[];
} => {
  const [first, ...others] = refs;
  return {
    ...(first ? { waitsFor: first } : {}),
    ...(others.length > 0 ? { alsoWaitsFor: others } : {}),
  };
};

/** A task that was not sent yet. It says what an agent has to do. */
export interface NewTask {
  readonly action: SignalAction;
  readonly phase?: PhaseId;
  readonly target?: CommentTarget;
  readonly message: string;
  readonly metadata?: Readonly<Record<string, unknown>>;
  /** The agent that the user chose. Without it, fixed rules decide. */
  readonly chosenAgent?: string;
  /** What the work is for, identified by its kind and id. */
  readonly origin?: TaskOrigin;
  /** Optional explicit context group for bounded warm context reuse within a series. */
  readonly contextGroup?: string;
  /** Direct dependency origin IDs for warm affinity matching. */
  readonly dependsOn?: readonly string[];
  /** Set for a reply: the first comment, and the built-in agent that handled the thread last. */
  readonly thread?: TaskThread;
  /** Tasks with the same value were sent to get one thing done. */
  readonly series?: string;
  /** The settled record this reports, so a task that waits for it does not get it twice. */
  readonly announces?: RecordRef;
  /** Built-in agents leave it to an agent that the user runs, unless the user chose one of them. */
  readonly forExternalAgent?: boolean;
  /** The rule of Auto to use, if it is not the one for the action. */
  readonly autoRule?: string;
}

/** Who sent a task. Only the server says so, and never what a client sends. */
export interface Sending {
  /**
   * Whoever sent it. If an agent sent it while it worked on another task, these are the agent and
   * the senders of that task, and all of them have to be allowed to send work. Missing while the
   * login is off.
   */
  readonly sender?: readonly ActorRef[];
  /** Sent before there was a login, so it counts as yours. Only an upgrade and follow-ups set it. */
  readonly beforeLogin?: true;
  /** Set while a sender may not send work. No agent gets the task until somebody sends it again. */
  readonly waitsForSenderSince?: Time;
}

/** One thing that an agent is asked to do, and what came of it. */
export interface Task extends NewTask, Sending {
  readonly id: string;
  /** Which Playbook or extension the action is from. Only in results, and never saved. */
  readonly playbook?: string;
  readonly status: TaskStatus;
  /** The current claim, or the last one if the task is no longer running. */
  readonly claimId?: string;
  readonly claimExpiresAt?: string;
  /** Whose key claimed it. For a built-in agent, this is the key of its controller. */
  readonly claimedBy?: ActorRef;
  /** The agent that has or had this task. It can be another one than `chosenAgent`. */
  readonly agent?: string;
  /** Which instance of a built-in agent. External agents have none. */
  readonly instance?: string;
  /** Set while the task has the project files for itself. */
  readonly editsProjectFiles?: true;
  /** Set if an external agent only reads the files of the project, so others can change them. */
  readonly leavesProjectFiles?: true;
  /**
   * Set on a task that no longer runs, while its agent still has the project files or the page:
   * because it waits for an answer, or because it has not stopped yet.
   */
  readonly keepsPlace?: true;
  /** The result, or the reason why there is none. */
  readonly summary?: string;
  /** Set on a closed task that an agent did not try. */
  readonly skipped?: true;
  /** The record this task waits for, or last waited for. */
  readonly waitsFor?: RecordRef;
  /** The others, if it waits for several. It continues when all of them are settled. */
  readonly alsoWaitsFor?: readonly RecordRef[];
  /** Pages and records that an operation saved for this task, such as `page:goals`. */
  readonly changed?: readonly string[];
  /**
   * Pages that an operation reconciled for this task, with or without saving them, and the
   * fingerprint of the artifact that each was reconciled with.
   */
  readonly aligned?: Readonly<Record<string, string>>;
  /** Pages that are not finished until then, besides the one that the task is about. */
  readonly waitingPages?: readonly string[];
  readonly waitingSince?: string;
  /** Set while the record is settled but no agent has received it yet. */
  readonly answerPending?: true;
  /** Time spent waiting for a person, which is not the time an agent needed. */
  readonly waitedMs?: number;
  readonly finishedAt?: string;
  /** Who finished or withdrew it. Missing if Atelier closed it by itself. */
  readonly finishedBy?: ActorRef;
  /** Project files that its agent had changed when it ended early. Nobody reverts them. */
  readonly leftFiles?: readonly string[];
  /** Set once the next agent that edits the project knows about them. */
  readonly leftFilesTold?: true;
  /** The signal that offers this work again. */
  readonly sentAgainAs?: string;
}

/** The ways an agent can finish a task. */
export type TaskResultKind = "done" | "failed" | "skipped" | "waiting";

export interface TaskResult {
  /**
   * `closed` means that an agent finished the whole signal without a result for this task.
   * `ready` means that the record the task waited for is settled.
   */
  readonly kind: TaskResultKind | "closed" | "ready";
  readonly summary?: string;
  /** What the next agent should know, beyond the summary. */
  readonly next?: string;
  /** Set if Atelier could detect what changed. */
  readonly changes?: ChangeList;
  /** What the result fields of the origin of the task say, by their names. */
  readonly resultFields?: ResultFieldValues;
  /** The finished origins that have to be done again, because of what this work found. */
  readonly about?: readonly string[];
  /** The task that this is the result of. */
  readonly taskId?: string;
  readonly waitsFor?: RecordRef;
  readonly alsoWaitsFor?: readonly RecordRef[];
  readonly waitingPages?: readonly string[];
  readonly at: string;
}

export type ResultFieldValues = Readonly<Record<string, unknown>>;

/**
 * Something that the result of a task has to say besides how it went. A Playbook declares it for a
 * task origin, and Core passes it on without knowing what it means.
 */
export interface ResultField {
  /** Its name in a result, and of the parameter of the agent tool. */
  readonly name: string;
  /** What an agent reports in it, with a description for the agent. */
  readonly schema: Readonly<Record<string, unknown>>;
  /** What the agent is told about it with its task. Null if this task has nothing to report. */
  readonly tell: (
    originId: string,
    records: CollectionRecordsMap,
  ) => string | null;
  /**
   * The rule, which runs for each task of the origin that gets a result. Returns what to save, or
   * undefined to save nothing, or throws an error to refuse the result.
   */
  readonly accept: (report: {
    readonly originId: string;
    readonly records: CollectionRecordsMap;
    readonly result: TaskResultKind;
    /** What the agent reported. Undefined if it reported nothing. */
    readonly reported: unknown;
    /** How many tasks get this result at once. */
    readonly taskCount: number;
  }) => unknown;
  /** What a saved value says to the agents that read the result, one line each. */
  readonly show?: (value: unknown) => readonly string[];
  /** The option of `atelier finish` that reports it, which can be given several times. */
  readonly option?: {
    readonly name: string;
    /** What follows it, such as `<number>=<result>`. */
    readonly value: string;
    /** One line of `atelier --help`. */
    readonly help: string;
    readonly parse: (values: readonly string[]) => unknown;
  };
}

/** What changed while an agent worked on a task. */
export interface ChangeList {
  /** Project files. A long list is cut, and `fileCount` is the full number. */
  readonly files: readonly string[];
  readonly fileCount: number;
  /** Pages and records, such as `page:goals`. */
  readonly artifacts: readonly string[];
  /** The length of the changes themselves, in characters. */
  readonly size: number;
}

/** What other agents can read about finished work. */
export interface OriginResult {
  readonly summary?: string;
  readonly next?: string;
  readonly changes?: ChangeList;
  readonly resultFields?: ResultFieldValues;
  /** What the result fields say, one line each. Core fills this in. */
  readonly shown?: readonly string[];
  readonly about?: readonly string[];
  readonly taskId?: string;
}

/** One line of the overview that agents get about the work of others. */
export interface OriginOverview {
  readonly id: string;
  readonly title: string;
  readonly status: string;
  /** Ids of the origins that come first. */
  readonly dependsOn: readonly string[];
  readonly result?: OriginResult;
}

/** What has to be true before the work on an origin can start. */
export interface TaskNeeds {
  /** The kind of work, which decides the agent. */
  readonly role?: string;
  readonly dependencies: readonly {
    readonly id: string;
    readonly title: string;
    readonly done: boolean;
  }[];
}

/** What the inbox says about a finished task, instead of the summary of its agent. */
export type InboxNotice = Pick<InboxEntry, "summary" | "awaits" | "link"> & {
  readonly kind?: "waiting" | "stopped";
};

/** Lets a Playbook give work from its own records to agents and save what came of it. */
export interface TaskOriginHandler {
  readonly kind: string;
  /** False when the origin is gone, or when the user already took care of it. */
  readonly wantsResult: (
    originId: string,
    records: CollectionRecordsMap,
  ) => boolean;
  /** Why an agent has to stop once the result is no longer wanted. */
  readonly withdrawnReason?: string;
  readonly saveResult: (
    originId: string,
    result: TaskResult,
    ctx: {
      readonly records: CollectionRecordsMap;
      readonly upsertRecord: (
        collection: string,
        id: string,
        data: Readonly<Record<string, unknown>>,
      ) => Promise<void>;
      /** The artifacts that operations saved for this task. */
      readonly saved: readonly string[];
    },
  ) => Promise<void>;
  /**
   * Saves that somebody chose another agent for its task, so that the next task of this origin goes
   * there too. Without an agent, Auto chooses. Like `saveResult`, this is no change of its own.
   */
  readonly saveChosenAgent?: (
    originId: string,
    agent: string | undefined,
    ctx: {
      readonly records: CollectionRecordsMap;
      readonly upsertRecord: (
        collection: string,
        id: string,
        data: Readonly<Record<string, unknown>>,
      ) => Promise<void>;
    },
  ) => Promise<void>;
  /**
   * How the inbox shows that a task of an origin is done. It is asked after `saveResult`. Null
   * means that there is no entry, and undefined means the usual one. A task that was not done
   * always has the usual one.
   */
  readonly inboxNotice?: (
    originId: string,
    records: CollectionRecordsMap,
  ) => InboxNotice | null | undefined;
  /** What a result of its tasks says besides done, failed, or skipped. */
  readonly resultFields?: readonly ResultField[];
  /** The collection that the origins are in. Saving a result changes it. */
  readonly collection?: string;
  /** What an origin needs. Without this, Auto chooses the agent by the action. */
  readonly needs?: (
    originId: string,
    records: CollectionRecordsMap,
  ) => TaskNeeds;
  /** Where the work comes from, such as the problem that it solves. The agent gets it as context. */
  readonly background?: (
    originId: string,
    state: {
      readonly records: CollectionRecordsMap;
      readonly pages: readonly Page[];
    },
  ) => string | null;
  /** Lets agents see each other's work: each origin, with its result. */
  readonly overview?: (
    records: CollectionRecordsMap,
  ) => readonly OriginOverview[];
  /**
   * What has to happen by itself after an agent finished a task as failed, such as sending its
   * findings back. The tasks belong to the same series. Those that wait for them stay open.
   */
  readonly afterFailure?: (
    originId: string,
    ctx: {
      readonly records: CollectionRecordsMap;
      readonly upsertRecord: (
        collection: string,
        id: string,
        data: Readonly<Record<string, unknown>>,
      ) => Promise<void>;
      /** Who had the last task of an origin of this kind. */
      readonly agentOf: (originId: string) => string | undefined;
      /** Whether an origin of this kind has an unfinished task. */
      readonly isBusy: (originId: string) => boolean;
    },
  ) => Promise<readonly NewTask[]>;
  /**
   * The work that follows after an agent finished a task as done, whoever did the other tasks. It
   * is asked once all results that were reported together are saved. The tasks are from whoever
   * sent this one. If they may not send work any more, nothing is sent. They are also from
   * everybody in `askedBy`, whose words the agent gets.
   */
  readonly afterTask?: (
    originId: string,
    ctx: {
      readonly pages: readonly Page[];
      readonly records: CollectionRecordsMap;
      readonly iterations: readonly Iteration[];
      /** Whether an origin of any kind has an unfinished task. */
      readonly isBusy: (origin: TaskOrigin) => boolean;
    },
  ) => readonly (NewTask & { readonly askedBy?: readonly ActorRef[] })[];
  /**
   * The last task of a series, once none of its tasks is unfinished. No agent sees that end if
   * several of them shared the work. Core sets the id of its origin to the series.
   */
  readonly afterSeries?: (
    series: string,
    records: CollectionRecordsMap,
  ) => NewTask | null;
  /** Set to false if finishing the whole signal says nothing about a single origin. */
  readonly finishesWithSignal?: boolean;
}

/** A claimed task, as an agent receives it. */
export interface TaskDelivery extends NewTask {
  readonly id: string;
  /** Which Playbook or extension the action is from. One of Core has none. */
  readonly playbook?: string;
  /** The settled record this task waited for. */
  readonly answer?: CollectionRecord;
  /** All of them, if it waited for several. */
  readonly answers?: readonly CollectionRecord[];
  /** `earlier` has the comments before this one, with their results. */
  readonly thread?: TaskThread & {
    readonly earlier?: string;
  };
  /** The results this work builds on, and one line for each other related origin. */
  readonly context?: string;
  /** Ids of the origins that have to be done first. */
  readonly dependsOn?: readonly string[];
  /** What the agent is told about the result fields that it has to report, by their names. */
  readonly resultFields?: Readonly<Record<string, string>>;
  /** The role required by the work, regardless of which agent is assigned. */
  readonly effectiveRole?: string;
}

export function isTaskFinal(task: Task): boolean {
  return (
    task.status === "done" ||
    task.status === "failed" ||
    task.status === "closed"
  );
}

export function isTaskClaimable(task: Task, nowMs: number): boolean {
  return (
    task.status === "ready" ||
    (task.status === "running" &&
      !(Date.parse(task.claimExpiresAt ?? "") > nowMs))
  );
}

/** What was asked for, without what came of it. Unknown fields are left out. */
export function asNewTask(task: NewTask): NewTask {
  return {
    action: task.action,
    message: task.message,
    ...(task.phase ? { phase: task.phase } : {}),
    ...(task.target ? { target: task.target } : {}),
    ...(task.metadata ? { metadata: task.metadata } : {}),
    ...(task.chosenAgent ? { chosenAgent: task.chosenAgent } : {}),
    ...(task.origin ? { origin: task.origin } : {}),
    ...(task.contextGroup ? { contextGroup: task.contextGroup } : {}),
    ...(task.dependsOn?.length ? { dependsOn: task.dependsOn } : {}),
    ...(task.thread ? { thread: task.thread } : {}),
    ...(task.series ? { series: task.series } : {}),
    ...(task.announces ? { announces: task.announces } : {}),
    ...(task.forExternalAgent ? { forExternalAgent: true } : {}),
    ...(task.autoRule ? { autoRule: task.autoRule } : {}),
  };
}

/** Who a task that follows this one is from, whether they still may send work or not. */
export const sendingAfter = ({ sender, beforeLogin }: Sending): Sending => ({
  ...(sender ? { sender } : {}),
  ...(beforeLogin ? { beforeLogin } : {}),
});

/** Gives new tasks their ids and their sender. They are ready then. */
export function createTasks(
  signalId: string,
  tasks: readonly NewTask[],
  sending: Sending = {},
): readonly Task[] {
  return tasks.map((task, i) => ({
    id: `${signalId}.${i + 1}`,
    ...asNewTask(task),
    ...sending,
    status: "ready",
  }));
}

/** The part of a signal that is saved. The rest follows from its tasks. */
export const storedSignal = (signal: StoredSignal): StoredSignal => ({
  id: signal.id,
  signalTarget: signal.signalTarget,
  initiativeId: signal.initiativeId,
  createdAt: signal.createdAt,
  ...(signal.claimedAt ? { claimedAt: signal.claimedAt } : {}),
  tasks: signal.tasks,
});

/** Puts tasks in a signal and works out what the signal says about its progress. */
export function withTasks(
  signal: StoredSignal,
  tasks: readonly Task[] = signal.tasks,
): Signal {
  const running = tasks
    .filter((t) => t.status === "running")
    .sort((a, b) =>
      (a.claimExpiresAt ?? "").localeCompare(b.claimExpiresAt ?? ""),
    )
    .at(-1);
  const status = running
    ? "claimed"
    : tasks.some((t) => t.status === "ready")
      ? "ready"
      : tasks.some((t) => t.status === "waiting")
        ? "waiting"
        : "done";
  const summaries = new Set(tasks.flatMap((t) => t.summary ?? []));
  const waitedMs = Math.max(0, ...tasks.map((t) => t.waitedMs ?? 0));
  const finishedAt = tasks
    .flatMap((t) => t.finishedAt ?? [])
    .sort()
    .at(-1);
  return {
    ...storedSignal(signal),
    tasks,
    status,
    ...(running?.claimId ? { claimId: running.claimId } : {}),
    ...(running?.claimExpiresAt
      ? { claimExpiresAt: running.claimExpiresAt }
      : {}),
    ...(waitedMs > 0 ? { waitedMs } : {}),
    ...(status === "done"
      ? {
          ...(finishedAt ? { finishedAt } : {}),
          ...(summaries.size > 0 ? { summary: [...summaries].join("\n") } : {}),
        }
      : {}),
  };
}
