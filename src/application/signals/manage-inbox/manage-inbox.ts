/** The entries that tell the user what came of the work. */
import {
  type ActorId,
  awaitedRecordOf,
  type CollectionRecordsMap,
  type InboxEntry,
  isAwaitedRecordSettled,
  type PlaybookBundle,
} from "../../../model/index.ts";
import type { InboxHost } from "./ports/host.ts";
import type { InboxStore } from "./ports/store.ts";

/**
 * The inbox as one person sees it. An entry only asks about the records that are still not settled.
 */
export function openInbox(
  inbox: readonly InboxEntry[],
  records: CollectionRecordsMap,
  playbook: Pick<PlaybookBundle, "awaitedRecords"> | undefined,
  person?: ActorId,
): readonly InboxEntry[] {
  return inbox.map((saved) => {
    const { readBy = [], ...rest } = saved;
    const isRead = person !== undefined && readBy.includes(person);
    const entry = { ...rest, read: rest.read || isRead };
    return entry.awaits
      ? {
          ...entry,
          awaits: entry.awaits.filter((ref) => {
            const record = records[ref.collection]?.find(
              (r) => r.id === ref.id,
            );
            if (!record) return false;
            const support = awaitedRecordOf(playbook, ref.collection);
            return !support || !isAwaitedRecordSettled(support, record);
          }),
        }
      : entry;
  });
}

export class ManageInbox {
  readonly #store: InboxStore;
  readonly #host: InboxHost;

  constructor(ports: {
    readonly store: InboxStore;
    readonly host: InboxHost;
  }) {
    this.#store = ports.store;
    this.#host = ports.host;
  }

  async markRead(id?: string): Promise<void> {
    return this.#store.runExclusive(async () => {
      const person = this.#host.person();
      const markAsRead = (e: InboxEntry): InboxEntry =>
        person
          ? { ...e, readBy: [...new Set([...(e.readBy ?? []), person])] }
          : { ...e, read: true };
      const inbox = (await this.#store.listInbox()).map((e) =>
        !id || e.id === id ? markAsRead(e) : e,
      );
      await this.#store.saveInbox(inbox);
      this.#host.notify("workspace-updated");
    });
  }

  async delete(id: string): Promise<void> {
    return this.#store.runExclusive(async () => {
      const inbox = (await this.#store.listInbox()).filter((e) => e.id !== id);
      await this.#store.saveInbox(inbox);
      this.#host.notify("workspace-updated");
    });
  }

  async clear(): Promise<void> {
    return this.#store.runExclusive(async () => {
      await this.#store.saveInbox([]);
      this.#host.notify("workspace-updated");
    });
  }
}
