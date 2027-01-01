import {
  type ArchivedPhaseSnapshot,
  type ArchiveReason,
  checkIterationChoice,
  comparedWith,
  type Iteration,
  type IterationChoice,
  type IterationPage,
  isTaskFinal,
  type PhaseId,
  pageArtifactId,
  type RemovedLinks,
  recordArchived,
  recordArtifactId,
  selectRelevantCollectionRecords,
  suggestIteration,
  toIterationPage,
  type Unready,
  withoutLinksTo,
} from "../../../model/index.ts";
import { dependencyInput } from "../dependencies.ts";
import type { ArchiveContent, ArchiveState } from "./ports/content.ts";
import type { ArchiveHost } from "./ports/host.ts";
import type { ArchivePlaybooks } from "./ports/playbooks.ts";
import type { ArchiveRecords } from "./ports/records.ts";
import type { ArchiveStore } from "./ports/store.ts";

export interface ArchiveInput {
  /** The slugs of pages. Their whole groups go. Without them, everything that is settled goes. */
  readonly pages?: readonly string[];
  /** Settled pages that stay with their groups, if `pages` is missing. */
  readonly keep?: readonly string[];
  readonly summary?: string;
  /** For each page or main page that is not ready, why it is archived anyway. */
  readonly reasons?: Readonly<Record<string, string>>;
  /** Where the user decided that, in the form of the Playbook. */
  readonly basis?: unknown;
}

const NOTHING = "Nothing was changed.";

export class Archive {
  readonly #store: ArchiveStore;
  readonly #content: ArchiveContent;
  readonly #host: ArchiveHost;
  readonly #playbooks: ArchivePlaybooks;
  readonly #records: ArchiveRecords;

  constructor(ports: {
    readonly store: ArchiveStore;
    readonly content: ArchiveContent;
    readonly host: ArchiveHost;
    readonly playbooks: ArchivePlaybooks;
    readonly records: ArchiveRecords;
  }) {
    this.#store = ports.store;
    this.#content = ports.content;
    this.#host = ports.host;
    this.#playbooks = ports.playbooks;
    this.#records = ports.records;
  }

  /** Moves pages into a new iteration. Pages that belong together only move together. */
  archive(input: ArchiveInput = {}): Promise<Iteration> {
    return this.#host.changeSource(async () => {
      const snap = await this.#content.snapshot();
      const choice = checkIterationChoice(snap, pagesOf(input, snap));
      const author = await this.#host.author();
      const reasons = checkReasons(choice.unready, input.reasons ?? {});
      if (reasons.length > 0 && !author.mayDecide) {
        throw new Error(
          `Only somebody with the permission \`decide\` can archive what is not ready. ${NOTHING}\n${listOf(choice.unready)}`,
        );
      }
      const openTasks = snap.signals
        .flatMap((s) => s.tasks)
        .filter((t) => !isTaskFinal(t));
      const { pages: leaving, copies, groups, unready } = choice;
      const archived = [...leaving, ...copies];
      const busy = openTasks.find(
        ({ target }) =>
          target?.kind === "page" && archived.some((p) => p.slug === target.id),
      );
      if (busy) {
        throw new Error(
          `An agent works on the page "${busy.target?.id}", or is about to. Wait until the task ${busy.id} is done, or withdraw it. ${NOTHING}`,
        );
      }
      const leavingSlugs = new Set(leaving.map((p) => p.slug));
      const remainingPages = snap.pages.filter(
        (p) => !leavingSlugs.has(p.slug),
      );
      const baseline = await this.#store.getDependencyBaseline();
      const gone = new Set(leaving.map((p) => pageArtifactId(p.slug)));

      const kept = await this.#playbooks
        .activeBundle(snap.playbook.id)
        ?.onArchive?.({
          ...author,
          pagesToArchive: leaving,
          ...{ copies, groups, unready, remainingPages, openTasks },
          ...(input.basis === undefined ? {} : { basis: input.basis }),
          comments: snap.comments,
          iterations: snap.iterations,
          records: snap.records,
          drift: snap.drift,
          collections: this.#playbooks.activeCollections(snap.playbook.id),
          playbook: snap.playbook,
          upsertRecord: async (col, id, data) => {
            await this.#records.upsertRecord(col, data, id);
          },
          deleteRecord: async (col, id) => {
            await this.#records.deleteRecord(col, id);
            gone.add(recordArtifactId(col, id));
          },
        });

      const collections = {
        ...this.#recordsOf(snap, archived),
        ...kept?.collections,
      };
      const unlinked = remainingPages.flatMap((page) => {
        // A new page with one of these slugs would otherwise get their links.
        const next = withoutLinksTo(leavingSlugs, page);
        return next === page ? [] : [{ page, next }];
      });
      const number =
        snap.iterations.reduce((max, it) => Math.max(max, it.number), 0) + 1;
      for (const slug of leavingSlugs) await this.#store.deletePage(slug);
      for (const { next } of unlinked) await this.#store.savePage(next);
      const before = dependencyInput(snap, this.#playbooks);
      const after = dependencyInput(
        await this.#store.getSnapshot(),
        this.#playbooks,
      );
      const closedAt = new Date().toISOString();
      const builtOn = comparedWith(before, after, baseline, gone);
      const iteration: Iteration = {
        id: `iter-${crypto.randomUUID().slice(0, 8)}`,
        number,
        closedAt,
        ...(author.actor ? { closedBy: author.actor } : {}),
        summary:
          input.summary?.trim() ||
          `Iteration #${number} (${countOf(archived.length)})`,
        pagesByPhase: pagesByPhase(choice),
        phaseSnapshots: this.#phasesOf(snap),
        ...(Object.keys(collections).length > 0 ? { collections } : {}),
        ...(reasons.length > 0
          ? {
              reasons: reasons.map((r) => ({
                ...r,
                ...(kept?.basis === undefined ? {} : { basis: kept.basis }),
              })),
            }
          : {}),
        ...(unlinked.length > 0
          ? { links: unlinked.map(({ page }) => linksOf(page)) }
          : {}),
        ...(Object.keys(builtOn).length > 0 ? { builtOn } : {}),
        ...(kept?.artifacts ? { artifacts: kept.artifacts } : {}),
      };

      await this.#store.saveIteration(iteration);
      for (const it of snap.iterations) {
        const artifacts = kept?.iterations?.[it.id];
        if (artifacts) await this.#store.saveIteration({ ...it, artifacts });
      }
      await this.#store.saveDependencyBaseline(
        recordArchived(
          before,
          after,
          await this.#store.getDependencyBaseline(),
          closedAt,
        ),
      );
      this.#host.notify(
        "workspace-updated",
        `Archived ${countOf(archived.length)} in iteration #${number}`,
      );
      return iteration;
    });
  }

  /** The ids of the records that the collections want to keep for these pages. */
  #recordsOf(
    { playbook, records }: ArchiveState,
    archived: IterationChoice["pages"],
  ): Readonly<Record<string, readonly string[]>> {
    const specs = this.#playbooks.activeCollections(playbook.id);
    const wanted = new Set([
      ...(this.#policyOf(playbook)?.snapshotCollections ?? []),
      ...specs
        .filter((s) => s.archiveRelevance && s.archiveRelevance !== "none")
        .map((s) => s.id),
    ]);
    return Object.fromEntries(
      [...wanted].flatMap((id) => {
        const spec = specs.find((s) => s.id === id);
        const list = records[id] ?? [];
        const mode = spec?.archiveRelevance ?? "referenced-by-pages";
        if (mode === "none") return [];
        const found =
          mode === "all"
            ? list
            : selectRelevantCollectionRecords(list, archived, spec?.summarize);
        return [[id, found.map((r) => r.id)]];
      }),
    );
  }

  #phasesOf({ playbook }: ArchiveState): readonly ArchivedPhaseSnapshot[] {
    const connectors = this.#policyOf(playbook)?.stageConnectors ?? {};
    return [...playbook.phases]
      .sort((a, b) => a.order - b.order)
      .map(({ id, label, order }) => ({
        ...{ id, label, order },
        ...(connectors[id] ? { connectorLabel: connectors[id] } : {}),
      }));
  }

  #policyOf(playbook: ArchiveState["playbook"]) {
    return (
      this.#playbooks.activeBundle(playbook.id)?.archive ?? playbook.archive
    );
  }
}

const countOf = (pages: number): string =>
  `${pages} page${pages === 1 ? "" : "s"}`;

/** The pages that somebody named, or everything that is settled. */
function pagesOf(
  { pages, keep }: ArchiveInput,
  snap: ArchiveState,
): readonly string[] {
  if (pages) {
    if (keep?.length) {
      throw new Error(
        `Name the pages to archive, or the ones to keep, but not both. ${NOTHING}`,
      );
    }
    return pages;
  }
  const settled = suggestIteration(snap, keep);
  if (settled.length > 0) return settled;
  throw new Error(
    "No settled pages are ready to archive. Finish or reconcile them first, or name the pages to archive.",
  );
}

const listOf = (unready: readonly Unready[]): string =>
  unready
    .map(
      ({ page, title, missing }) =>
        `- ${page} ("${title}"): ${missing.join(", ") || "not settled"}`,
    )
    .join("\n");

/** Throws unless everything that is not ready has a reason, and names all that need one. */
function checkReasons(
  unready: readonly Unready[],
  given: Readonly<Record<string, string>>,
): readonly Omit<ArchiveReason, "basis">[] {
  const reasonFor = (page: string) => given[page]?.trim();
  const without = unready.filter(({ page }) => !reasonFor(page));
  if (without.length > 0) {
    throw new Error(
      `Something is missing here, so each of these needs a reason of its own, such as \`--reason ${without[0]?.page}=<text>\`. ${NOTHING}\n${listOf(without)}`,
    );
  }
  return unready.map(({ page, missing }) => ({
    ...{ page, missing },
    reason: reasonFor(page) ?? "",
  }));
}

function pagesByPhase({
  pages,
  copies,
}: IterationChoice): Readonly<Record<PhaseId, readonly IterationPage[]>> {
  return Object.groupBy(
    [
      ...pages.map(toIterationPage),
      ...copies.map((p) => ({ ...toIterationPage(p), copy: true as const })),
    ],
    (page) => page.phase,
  ) as Record<PhaseId, IterationPage[]>;
}

const linksOf = ({
  slug,
  dependsOn,
  parentSlug,
}: IterationChoice["pages"][number]): RemovedLinks => ({
  page: slug,
  ...(dependsOn ? { dependsOn } : {}),
  ...(parentSlug === undefined ? {} : { parentSlug }),
});
