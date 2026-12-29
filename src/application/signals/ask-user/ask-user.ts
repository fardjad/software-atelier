/** Asks the user for something that an agent needs, and saves the reply. */
import {
  type AwaitedRecordSupport,
  awaitedRecordOf,
  awaitedRecordSupports,
  type CollectionRecord,
  isAwaitedRecordSettled,
  type UserReply,
  type UserRequest,
  type UserRequestSupport,
  userRequestSupportOf,
  waitingFor,
} from "../../../model/index.ts";
import { makeId } from "../signal-rules.ts";
import type { AskHost } from "./ports/host.ts";
import type { AskStore } from "./ports/store.ts";

export class AskUser {
  readonly #store: AskStore;
  readonly #host: AskHost;

  constructor(ports: { readonly store: AskStore; readonly host: AskHost }) {
    this.#store = ports.store;
    this.#host = ports.host;
  }

  /**
   * Saves what an agent asks the user, and lets the tasks wait for the reply. With `id`, they wait
   * for a record that somebody asked already. `answer` is set if there is one already, and then
   * the tasks go on. With `more`, they wait until all of them have a reply.
   */
  async ask(input: {
    readonly claimId: string;
    readonly taskIds: readonly string[];
    readonly claimForMs?: number;
    readonly userRequest?: UserRequest;
    readonly more?: readonly UserRequest[];
    readonly id?: string;
    readonly pages: readonly string[];
  }): Promise<{
    readonly id: string;
    readonly collection: string;
    readonly userRequest: UserRequest;
    readonly more?: readonly {
      readonly id: string;
      readonly userRequest: UserRequest;
    }[];
    readonly answer?: string;
  }> {
    const {
      claimId,
      taskIds,
      claimForMs,
      userRequest,
      more = [],
      pages,
    } = input;
    const support = await this.#userRequests();
    const { collection } = support;
    const lost = (await this.#host.checkTasks(claimId, taskIds)).find(
      (t) => !t.held,
    );
    if (lost) throw new Error(lost.reason ?? `You do not have "${lost.id}".`);
    for (const slug of pages) {
      if (!(await this.#host.getPage(slug))) {
        throw new Error(`There is no page "${slug}".`);
      }
    }
    const id = input.id ?? makeId("q");
    if (userRequest) {
      await this.#host.upsertRecord(
        collection,
        support.create(userRequest),
        id,
      );
    }
    const others: { id: string; userRequest: UserRequest }[] = [];
    for (const other of more) {
      const otherId = makeId("q");
      await this.#host.upsertRecord(collection, support.create(other), otherId);
      others.push({ id: otherId, userRequest: other });
    }
    const { answer, answers } = await this.#host.finishTasks({
      claimId,
      taskIds,
      result: "waiting",
      ...waitingFor(
        [id, ...others.map((o) => o.id)].map((i) => ({ collection, id: i })),
      ),
      waitingPages: pages,
      ...(claimForMs ? { claimForMs } : {}),
    });
    const record = await this.#store.getRecord(collection, id);
    if (!record) throw new Error(`There is no record "${collection}/${id}".`);
    const savedRequest = support.read(record);
    return {
      id,
      collection,
      userRequest: savedRequest,
      ...(others.length > 0 ? { more: others } : {}),
      ...(answer
        ? { answer: await this.readAnswers(answers ?? [answer]) }
        : {}),
    };
  }

  /** Saves what the user replied. Whoever waits for the record can go on. */
  async reply(collection: string, id: string, reply: UserReply): Promise<void>;
  async reply(id: string, reply: UserReply): Promise<void>;
  async reply(
    collectionOrId: string,
    idOrReply: string | UserReply,
    maybeReply?: UserReply,
  ): Promise<void> {
    const [collection, id, reply] =
      typeof idOrReply === "string"
        ? [collectionOrId, idOrReply, maybeReply as UserReply]
        : [(await this.#userRequests()).collection, collectionOrId, idOrReply];
    const support = await this.#supportOf(collection);
    await this.#store.runExclusive(async () => {
      const record = await this.#store.getRecord(collection, id);
      if (!record) throw new Error(`There is no record "${collection}/${id}".`);
      if (isAwaitedRecordSettled(support, record)) {
        throw new Error("This record has a reply already.");
      }
      if (reply.selected.length === 0 && !reply.text.trim()) {
        throw new Error("The reply is empty.");
      }
      await this.#host.upsertRecord(
        collection,
        support.reply(record, reply),
        id,
      );
    });
  }

  /** The replies in the words of the user. */
  async readAnswers(records: readonly CollectionRecord[]): Promise<string> {
    const [first, ...others] = records;
    if (first && others.length === 0) {
      return (await this.#supportOf(first.collection)).replyText(first);
    }
    const lines: string[] = [];
    for (const record of records) {
      const support = await this.#supportOf(record.collection);
      lines.push(
        `- ${support.read(record).title}: ${support.replyText(record)}`,
      );
    }
    return lines.join("\n");
  }

  async #supportOf(
    collection: string,
  ): Promise<
    AwaitedRecordSupport & UserRequestSupport & { readonly collection: string }
  > {
    const all = awaitedRecordOf(await this.#host.playbook(), collection);
    const support = userRequestSupportOf(all);
    if (all && support) {
      return { ...all, collection: all.collection ?? collection, ...support };
    }
    throw new Error(
      `The Playbook of this initiative does not say what a reply to "${collection}" saves. Finish the task as skipped, and say what you need to know.`,
    );
  }

  async #userRequests(
    collection?: string,
  ): Promise<UserRequestSupport & { readonly collection: string }> {
    if (collection) return this.#supportOf(collection);
    const bundle = await this.#host.playbook();
    for (const all of awaitedRecordSupports(bundle)) {
      const support = userRequestSupportOf(all);
      if (support)
        return { ...all, collection: all.collection ?? "", ...support };
    }
    throw new Error(
      "The Playbook of this initiative has no awaited record that an agent can ask about, so nothing can wait for one. Finish the task as skipped, and say what you need to know.",
    );
  }
}
