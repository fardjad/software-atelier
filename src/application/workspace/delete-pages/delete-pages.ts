import {
  checkPagesToDelete,
  type DeleteEffect,
  type DeletePagesResult,
  listIterationPages,
  type Page,
  recordArchived,
} from "../../../model/index.ts";
import { dependencyInput } from "../dependencies.ts";
import {
  pageDeleted,
  recordDeleted,
  recordHappened,
} from "../what-happened.ts";
import { checkNobodyWorksOn, openTasksOf } from "../work-on-pages.ts";
import type { DeletePagesContent, DeletePagesState } from "./ports/content.ts";
import type { DeletePagesHost } from "./ports/host.ts";
import type { DeletePagesPlaybooks } from "./ports/playbooks.ts";
import type { DeletePagesStore } from "./ports/store.ts";

export interface DeletePagesInput {
  /** The slugs of the pages. */
  readonly pages: readonly string[];
  /** Whether the pages that belong together with them go too, unless others need them. */
  readonly withGroups?: boolean | undefined;
  /** Where the user decided that, in the form of the Playbook. */
  readonly basis?: unknown;
}

type PageName = Pick<Page, "slug" | "title">;

/** What goes, and what happens to everything that belongs to it. */
export interface DeletedPages
  extends Pick<DeletePagesResult, "takesDecisionBack" | "needsBasis"> {
  readonly pages: readonly PageName[];
  /** Pages of the same groups that stay, because something else needs them. */
  readonly keptPages: readonly PageName[];
  readonly effects: readonly DeleteEffect[];
}

export class DeletePages {
  readonly #store: DeletePagesStore;
  readonly #content: DeletePagesContent;
  readonly #host: DeletePagesHost;
  readonly #playbooks: DeletePagesPlaybooks;

  constructor(ports: {
    readonly store: DeletePagesStore;
    readonly content: DeletePagesContent;
    readonly host: DeletePagesHost;
    readonly playbooks: DeletePagesPlaybooks;
  }) {
    this.#store = ports.store;
    this.#content = ports.content;
    this.#host = ports.host;
    this.#playbooks = ports.playbooks;
  }

  /** Changes nothing. It fails if the pages cannot be deleted, and says why. */
  async preview(input: DeletePagesInput): Promise<DeletedPages> {
    const { deleted } = await this.#choose(input, true);
    return deleted;
  }

  /** Deletes pages for good, with what only belongs to them. */
  deletePages(input: DeletePagesInput): Promise<DeletedPages> {
    return this.#host.changeSource(async () => {
      const { snap, result, deleted } = await this.#choose(input, false);
      const { mayDecide } = await this.#host.author();
      if (result?.takesDecisionBack && !mayDecide) {
        throw new Error(
          "This takes back what somebody decided, and you need the permission `decide` for that. Nothing was changed.",
        );
      }
      for (const page of deleted.pages) {
        await this.#store.deletePage(page.slug);
        this.#host.notify("page-updated", pageDeleted(page));
      }
      await this.#saveRecords(snap, result ?? { effects: [] });
      await this.#saveIterations(snap, deleted.pages, result?.iterations);
      await this.#store.saveDependencyBaseline(
        recordArchived(
          dependencyInput(snap, this.#playbooks),
          dependencyInput(await this.#store.getSnapshot(), this.#playbooks),
          await this.#store.getDependencyBaseline(),
          new Date().toISOString(),
        ),
      );
      return deleted;
    });
  }

  async #choose(input: DeletePagesInput, isPreview: boolean) {
    const snap = await this.#content.snapshot();
    const { pages, kept } = checkPagesToDelete(
      snap,
      input.pages,
      input.withGroups ?? false,
    );
    const openTasks = openTasksOf(snap.signals);
    checkNobodyWorksOn(pages, openTasks);
    const result = this.#playbooks
      .activeBundle(snap.playbook.id)
      ?.onDeletePages?.({
        ...(await this.#host.author()),
        ...{ pages, openTasks, isPreview },
        remainingPages: snap.pages.filter((p) => !pages.includes(p)),
        ...(input.basis === undefined ? {} : { basis: input.basis }),
        comments: snap.comments,
        iterations: snap.iterations,
        records: snap.records,
      });
    const nameOf = ({ slug, title }: Page): PageName => ({ slug, title });
    const deleted: DeletedPages = {
      pages: pages.map(nameOf),
      keptPages: kept.map(nameOf),
      effects: result?.effects ?? [],
      ...(result?.takesDecisionBack ? { takesDecisionBack: true } : {}),
      ...(result?.needsBasis ? { needsBasis: true } : {}),
    };
    return { snap, result, deleted };
  }

  async #saveRecords(
    { playbook, records }: DeletePagesState,
    { deleteRecords = [], saveRecords = [] }: DeletePagesResult,
  ): Promise<void> {
    const specs = this.#playbooks.activeCollections(playbook.id);
    const specOf = (id: string) => specs.find((s) => s.id === id);
    const before = (collection: string, id: string) =>
      records[collection]?.find((r) => r.id === id);
    for (const { collection, id } of deleteRecords) {
      const record = before(collection, id);
      if (!record) continue;
      await this.#store.deleteRecord(collection, id);
      this.#host.notify(
        "workspace-updated",
        recordDeleted(specOf(collection), record),
      );
    }
    for (const { collection, id, data } of saveRecords) {
      const updatedAt = new Date().toISOString();
      const old = before(collection, id);
      const record = { ...old, collection, id, data, updatedAt };
      await this.#store.saveRecord(collection, record);
      this.#host.notify(
        "workspace-updated",
        recordHappened(specOf(collection), record, old),
      );
    }
  }

  async #saveIterations(
    { iterations }: DeletePagesState,
    deleted: readonly PageName[],
    changed: DeletePagesResult["iterations"] = {},
  ): Promise<void> {
    const isGone = (slug: string) => deleted.some((p) => p.slug === slug);
    for (const iteration of iterations) {
      const change = changed[iteration.id];
      const { links, ...rest } = iteration;
      // A new page with the slug of a deleted one must not get its links back.
      const left = links?.filter((l) => !isGone(l.page));
      if (!change && left?.length === links?.length) continue;
      if (
        change &&
        !change.isNeeded &&
        listIterationPages(iteration).length === 0
      ) {
        await this.#store.deleteIteration(iteration.id);
        continue;
      }
      await this.#store.saveIteration({
        ...rest,
        ...(left?.length ? { links: left } : {}),
        ...(change ? { artifacts: change.artifacts } : {}),
      });
    }
  }
}
