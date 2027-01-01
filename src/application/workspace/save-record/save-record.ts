import {
  assertRevision,
  type CollectionRecord,
  computeRecordRevision,
  readableIdFrom,
  recordArtifactId,
} from "../../../model/index.ts";
import { recordSaved } from "../dependencies.ts";
import { RecordIdError } from "../errors.ts";
import { prepareRecord } from "../prepare-record.ts";
import { recordDeleted, recordHappened } from "../what-happened.ts";
import type { RecordCheck } from "./ports/check.ts";
import type { RecordContent } from "./ports/content.ts";
import type { RecordHost } from "./ports/host.ts";
import type { RecordPlaybooks } from "./ports/playbooks.ts";
import type { RecordStore } from "./ports/store.ts";

export class SaveRecord {
  readonly #store: RecordStore;
  readonly #content: RecordContent;
  readonly #host: RecordHost;
  readonly #playbooks: RecordPlaybooks;
  readonly #check: RecordCheck;

  constructor(ports: {
    readonly store: RecordStore;
    readonly content: RecordContent;
    readonly host: RecordHost;
    readonly playbooks: RecordPlaybooks;
    readonly check: RecordCheck;
  }) {
    this.#store = ports.store;
    this.#content = ports.content;
    this.#host = ports.host;
    this.#playbooks = ports.playbooks;
    this.#check = ports.check;
  }

  async upsertRecord(
    collection: string,
    data: Readonly<Record<string, unknown>>,
    explicitId?: string,
    options: { readonly ifRevision?: string } = {},
  ): Promise<CollectionRecord> {
    return this.#host.changeSource(async () => {
      const snap = await this.#content.snapshot();
      const spec = this.#playbooks
        .activeCollections(snap.playbook.id)
        .find((c) => c.id === collection);

      const id =
        spec?.cardinality === "singleton"
          ? (explicitId ?? "default")
          : (explicitId ??
            (typeof data.id === "string" && data.id.trim()
              ? data.id.trim()
              : spec?.idFrom
                ? await this.#idFromField(collection, spec.idFrom, data)
                : `${collection.slice(0, 4)}-${crypto.randomUUID().slice(0, 8)}`));

      if (options.ifRevision !== undefined) {
        const stored = await this.#store.getRecord(collection, id);
        assertRevision(
          `Record "${collection}/${id}"`,
          options.ifRevision,
          stored ? computeRecordRevision(stored) : null,
        );
      }

      const record = prepareRecord(snap, collection, id, data, {
        playbooks: this.#playbooks,
        check: this.#check,
        author: await this.#host.author(),
      });
      await this.#store.saveRecord(collection, record);
      await recordSaved(this.#store, this.#playbooks, snap, [
        recordArtifactId(collection, id),
      ]);
      const before = snap.records[collection]?.find((r) => r.id === id);
      this.#host.notify(
        "workspace-updated",
        recordHappened(spec, record, before),
      );
      return { ...record, revision: computeRecordRevision(record) };
    });
  }

  async deleteRecord(
    collection: string,
    id: string,
  ): Promise<{ readonly deleted: boolean }> {
    return this.#host.changeSource(async () => {
      const existing = await this.#store.getRecord(collection, id);
      if (!existing) return { deleted: false };
      const { mayDecide } = await this.#host.author();
      const { playbook, pages, iterations, records, comments } =
        await this.#content.snapshot();
      this.#playbooks.activeBundle(playbook.id)?.checkRecordDelete?.({
        collection,
        record: existing,
        pages,
        iterations,
        records,
        comments,
        mayDecide,
      });
      await this.#store.deleteRecord(collection, id);
      const spec = this.#playbooks
        .activeCollections(playbook.id)
        .find((c) => c.id === collection);
      this.#host.notify("workspace-updated", recordDeleted(spec, existing));
      return { deleted: true };
    });
  }

  /** Such as `retry-a-payment-twice` from a record's title. */
  async #idFromField(
    collection: string,
    field: string,
    data: Readonly<Record<string, unknown>>,
  ): Promise<string> {
    const text = data[field];
    const id = typeof text === "string" ? readableIdFrom(text) : "";
    if (!id) {
      throw new RecordIdError(
        `This needs a \`${field}\` with letters or digits, so that it can get an id from it. Or choose an id yourself.`,
      );
    }
    if (await this.#store.getRecord(collection, id)) {
      throw new RecordIdError(
        `The id "${id}" from the ${field} is already taken in ${collection}. Choose another one.`,
      );
    }
    return id;
  }
}
