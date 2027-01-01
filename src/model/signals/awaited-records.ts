import type { ActorRef } from "../access/index.ts";
import type { CollectionRecord } from "../workspace/index.ts";
import type { TaskOriginHandler } from "./tasks.ts";

/** What an agent asks the user. */
export interface UserRequest {
  readonly title: string;
  readonly text: string;
  /** Without options, the user writes the reply. */
  readonly options: readonly {
    readonly label: string;
    readonly description?: string;
    readonly recommended?: boolean;
  }[];
}

/** What the user replied to a UserRequest. `selected` are positions in the options. */
export interface UserReply {
  readonly selected: readonly number[];
  readonly text: string;
}

/** One collection of records that a task can wait for. */
export interface AwaitedRecordSupport {
  readonly collection?: string;
  /** When the record needs no further reply. */
  readonly isSettled: (record: CollectionRecord) => boolean;
  /** Who settled it, if the record says so. An agent that asked then works for them too. */
  readonly settledBy?: (record: CollectionRecord) => ActorRef | undefined;
  /** What an agent asks, as the data of a new record of this collection. */
  readonly create?: (
    userRequest: UserRequest,
  ) => Readonly<Record<string, unknown>>;
  /** What an agent asked, as a user request. */
  readonly read?: (record: CollectionRecord) => UserRequest;
  /** Saves the reply in the record. */
  readonly reply?: (
    record: CollectionRecord,
    reply: UserReply,
  ) => Readonly<Record<string, unknown>>;
  /** The reply in the words of the user. */
  readonly replyText?: (record: CollectionRecord) => string;
}

/** A collection of awaited records in which built-in agents can ask the user. */
export interface UserRequestSupport {
  readonly create: (
    userRequest: UserRequest,
  ) => Readonly<Record<string, unknown>>;
  readonly read: (record: CollectionRecord) => UserRequest;
  readonly reply: (
    record: CollectionRecord,
    reply: UserReply,
  ) => Readonly<Record<string, unknown>>;
  readonly replyText: (record: CollectionRecord) => string;
}

/** The part of `PlaybookBundle` that connects a Playbook to signals and tasks. */
export interface SignalsBundle {
  /** For each collection, when a record is settled, what an agent asks, and how a reply is saved. */
  readonly awaitedRecords?:
    | readonly AwaitedRecordSupport[]
    | Readonly<Record<string, AwaitedRecordSupport>>;
  /** The kinds of signals that it sends, besides those of Core. */
  readonly signalActions?: readonly string[];
  /** Connects records of this Playbook to the tasks of agents. */
  readonly taskOrigins?: readonly TaskOriginHandler[];
}

/** The awaited record collections of a Playbook, also when it writes them by collection name. */
export const awaitedRecordSupports = (
  bundle: Pick<SignalsBundle, "awaitedRecords"> | null | undefined,
): readonly AwaitedRecordSupport[] => {
  const all = bundle?.awaitedRecords;
  if (!all) return [];
  if (Array.isArray(all)) return all;
  return Object.entries(all).map(([collection, support]) => ({
    ...support,
    collection: support.collection ?? collection,
  }));
};

/** One awaited record collection of a Playbook, by its name. */
export const awaitedRecordOf = (
  bundle: Pick<SignalsBundle, "awaitedRecords"> | null | undefined,
  collection: string,
): AwaitedRecordSupport | undefined =>
  awaitedRecordSupports(bundle).find((one) => one.collection === collection);

/** Whether a record of this collection is settled. */
export const isAwaitedRecordSettled = (
  support: AwaitedRecordSupport,
  record: CollectionRecord,
): boolean => {
  const check = support.isSettled;
  if (!check) {
    throw new Error(
      `The Playbook does not say when a record of "${support.collection ?? record.collection}" is settled.`,
    );
  }
  return check(record);
};

/** How an agent asks and how a reply is saved, if the collection supports it. */
export const userRequestSupportOf = (
  support: AwaitedRecordSupport | undefined,
): UserRequestSupport | undefined => {
  const create = support?.create;
  const read = support?.read;
  const reply = support?.reply;
  const replyText = support?.replyText;
  return create && read && reply && replyText
    ? { create, read, reply, replyText }
    : undefined;
};
