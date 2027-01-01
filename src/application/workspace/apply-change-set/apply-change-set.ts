import {
  type ArtifactId,
  applyMarkdownPatches,
  assertRevision,
  type ChangeSet,
  type ChangeSetResult,
  type CollectionRecord,
  computePageRevision,
  computeRecordRevision,
  type OperationConflict,
  type Page,
  pageArtifactId,
  recordArtifactId,
} from "../../../model/index.ts";
import { recordSaved } from "../dependencies.ts";
import { preparePage } from "../prepare-page.ts";
import { prepareRecord } from "../prepare-record.ts";
import { pageHappened, recordHappened } from "../what-happened.ts";
import type { ChangeSetCheck } from "./ports/check.ts";
import type { ChangeSetContent } from "./ports/content.ts";
import type { ChangeSetHost } from "./ports/host.ts";
import type { ChangeSetLifecycle } from "./ports/lifecycle.ts";
import type { ChangeSetPlaybooks } from "./ports/playbooks.ts";
import type { ChangeSetStore } from "./ports/store.ts";

export { applyChangeSet, parseChangeSet } from "./operation.ts";

function assertName(name: string): void {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(name)) {
    throw new Error(
      `"${name}" can only have letters, digits, dots, hyphens, and underscores.`,
    );
  }
}

export class ApplyChangeSet {
  readonly #store: ChangeSetStore;
  readonly #content: ChangeSetContent;
  readonly #host: ChangeSetHost;
  readonly #playbooks: ChangeSetPlaybooks;
  readonly #check: ChangeSetCheck;
  readonly #lifecycle: ChangeSetLifecycle;

  constructor(ports: {
    readonly store: ChangeSetStore;
    readonly content: ChangeSetContent;
    readonly host: ChangeSetHost;
    readonly playbooks: ChangeSetPlaybooks;
    readonly check: ChangeSetCheck;
    readonly lifecycle: ChangeSetLifecycle;
  }) {
    this.#store = ports.store;
    this.#content = ports.content;
    this.#host = ports.host;
    this.#playbooks = ports.playbooks;
    this.#check = ports.check;
    this.#lifecycle = ports.lifecycle;
  }

  /**
   * Saves all of these edits, or none of them if one is not possible or uses an older revision.
   * The caller holds the write lock and has checked that the initiative can be changed.
   */
  async apply(changes: ChangeSet): Promise<ChangeSetResult> {
    const snap = await this.#content.snapshot();
    const author = await this.#host.author();
    const conflicts: OperationConflict[] = [];
    const pages = new Map<string, Page>();
    const records = new Map<string, CollectionRecord>();
    // Later edits see the earlier ones, including changes to records they depend on.
    let working = snap.records;

    const prepare = (
      on: ArtifactId,
      expected: string | undefined,
      current: string | null,
      edit: () => void,
    ) => {
      try {
        if (pages.has(on) || records.has(on)) {
          throw new Error("It is listed twice.");
        }
        if (expected === undefined && current !== null) {
          throw new Error("It already exists. Read it, and pass its revision.");
        }
        assertRevision(on, expected, current);
        edit();
      } catch (err) {
        conflicts.push({
          on,
          reason: err instanceof Error ? err.message : String(err),
          ...(current !== null && current !== expected
            ? { currentRevision: current }
            : {}),
        });
      }
    };

    for (const edit of changes.records ?? []) {
      const { collection, id } = edit;
      const stored = snap.records[collection]?.find((r) => r.id === id);
      const on = recordArtifactId(collection, id);
      prepare(
        on,
        edit.revision,
        stored ? computeRecordRevision(stored) : null,
        () => {
          if (!stored) assertName(id);
          const known = this.#playbooks
            .activeCollections(snap.playbook.id)
            .some((c) => c.id === collection);
          if (!known) {
            throw new Error(`There is no collection "${collection}".`);
          }
          if (Boolean(edit.data) === Boolean(edit.set)) {
            throw new Error("Pass either `data` or `set`.");
          }
          const record = prepareRecord(
            { ...snap, records: working },
            collection,
            id,
            edit.data ?? {
              ...stored?.data,
              updatedAt: undefined,
              ...edit.set,
            },
            {
              playbooks: this.#playbooks,
              check: this.#check,
              author,
            },
          );
          records.set(on, record);
          working = {
            ...working,
            [collection]: [
              ...(working[collection] ?? []).filter((r) => r.id !== id),
              record,
            ],
          };
        },
      );
    }

    for (const edit of changes.pages ?? []) {
      const { slug, revision, patches, ...fields } = edit;
      const stored = snap.pages.find((p) => p.slug === slug);
      const on = pageArtifactId(slug);
      prepare(on, revision, stored ? computePageRevision(stored) : null, () => {
        if (!stored) assertName(slug);
        const phase = fields.phase ?? stored?.phase;
        const title = fields.title ?? stored?.title;
        if (!phase || !title) {
          throw new Error("A new page needs a `phase` and a `title`.");
        }
        if (!snap.playbook.phases.some((p) => p.id === phase)) {
          throw new Error(`There is no phase "${phase}".`);
        }
        if (patches && fields.body !== undefined) {
          throw new Error("Pass either `patches` or `body`.");
        }
        const body = fields.body ?? stored?.body ?? "";
        pages.set(
          on,
          preparePage(
            {
              ...fields,
              slug,
              phase,
              title,
              summary: fields.summary ?? stored?.summary ?? "",
              body: patches ? applyMarkdownPatches(body, patches).body : body,
            },
            stored,
            author.actor,
          ),
        );
      });
    }

    if (conflicts.length > 0) return { conflicts, saved: [] };
    for (const record of records.values()) {
      await this.#store.saveRecord(record.collection, record);
    }
    for (const page of pages.values()) await this.#store.savePage(page);
    await recordSaved(this.#store, this.#playbooks, snap, [
      ...records.keys(),
      ...pages.keys(),
    ]);
    await this.#lifecycle.refreshStored();
    const specs = this.#playbooks.activeCollections(snap.playbook.id);
    for (const record of records.values()) {
      const { collection, id } = record;
      this.#host.notify(
        "workspace-updated",
        recordHappened(
          specs.find((c) => c.id === collection),
          record,
          snap.records[collection]?.find((r) => r.id === id),
        ),
      );
    }
    for (const page of pages.values()) {
      const before = snap.pages.find((p) => p.slug === page.slug);
      this.#host.notify("workspace-updated", pageHappened(page, before));
    }
    return {
      conflicts,
      saved: [
        ...Array.from(records, ([id, record]) => ({
          id,
          revision: computeRecordRevision(record),
        })),
        ...Array.from(pages, ([id, page]) => ({
          id,
          revision: computePageRevision(page),
        })),
      ],
    };
  }
}
