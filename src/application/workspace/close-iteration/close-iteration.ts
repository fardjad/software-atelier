import {
  type ArchivedPhaseSnapshot,
  checkIterationChoice,
  type Iteration,
  type IterationPage,
  type PhaseId,
  recordClosedIteration,
  selectRelevantCollectionRecords,
  suggestIteration,
  toIterationPage,
  withoutLinksTo,
} from "../../../model/index.ts";
import { dependencyInput } from "../dependencies.ts";
import type { IterationContent } from "./ports/content.ts";
import type { IterationHost } from "./ports/host.ts";
import type { IterationPlaybooks } from "./ports/playbooks.ts";
import type { IterationRecords } from "./ports/records.ts";
import type { IterationStore } from "./ports/store.ts";

export class CloseIteration {
  readonly #store: IterationStore;
  readonly #content: IterationContent;
  readonly #host: IterationHost;
  readonly #playbooks: IterationPlaybooks;
  readonly #records: IterationRecords;

  constructor(ports: {
    readonly store: IterationStore;
    readonly content: IterationContent;
    readonly host: IterationHost;
    readonly playbooks: IterationPlaybooks;
    readonly records: IterationRecords;
  }) {
    this.#store = ports.store;
    this.#content = ports.content;
    this.#host = ports.host;
    this.#playbooks = ports.playbooks;
    this.#records = ports.records;
  }

  /**
   * Moves pages into a new iteration: these, or everything that is settled. Pages that belong
   * together only move together.
   */
  async closeIteration(
    summary?: string,
    slugs?: readonly string[],
  ): Promise<Iteration> {
    return this.#host.changeSource(async () => {
      const snap = await this.#content.snapshot();
      const bundle = this.#playbooks.activeBundle(snap.playbook.id);
      const archivePolicy = bundle?.archive ?? snap.playbook.archive;

      const wanted = slugs ?? suggestIteration(snap, {});
      if (!slugs && wanted.length === 0) {
        throw new Error(
          "No settled archivable pages ready to close. Finish or reconcile the pages first, as the rules of the Playbook say.",
        );
      }
      const {
        pages: leaving,
        copies,
        groups,
      } = checkIterationChoice(snap, wanted);
      const remainingPages = snap.pages.filter((p) => !leaving.includes(p));

      const pagesByPhase: Record<PhaseId, IterationPage[]> = {};
      for (const p of [...leaving, ...copies]) {
        const bucket = pagesByPhase[p.phase] ?? [];
        bucket.push({
          ...toIterationPage(p),
          ...(copies.includes(p) ? { copy: true as const } : {}),
        });
        pagesByPhase[p.phase] = bucket;
      }

      const phaseSnapshots: ArchivedPhaseSnapshot[] = [...snap.playbook.phases]
        .sort((a, b) => a.order - b.order)
        .map((ph) => ({
          id: ph.id,
          label: ph.label,
          order: ph.order,
          ...(archivePolicy?.stageConnectors?.[ph.id]
            ? { connectorLabel: archivePolicy.stageConnectors[ph.id] }
            : {}),
        }));

      // Declarative collection auto-snapshot by page relevance
      const collectionsSnapshot: Record<string, readonly string[]> = {};
      const specs = this.#playbooks.activeCollections(snap.playbook.id);
      const requestedCols = new Set<string>([
        ...(archivePolicy?.snapshotCollections ?? []),
        ...specs
          .filter((s) => s.archiveRelevance && s.archiveRelevance !== "none")
          .map((s) => s.id),
      ]);
      for (const colId of requestedCols) {
        const spec = specs.find((s) => s.id === colId);
        const list = snap.records[colId] ?? [];
        const mode = spec?.archiveRelevance ?? "referenced-by-pages";
        if (mode === "all") {
          collectionsSnapshot[colId] = list.map((r) => r.id);
        } else if (mode === "referenced-by-pages") {
          collectionsSnapshot[colId] = selectRelevantCollectionRecords(
            list,
            [...leaving, ...copies],
            spec?.summarize,
          ).map((r) => r.id);
        }
      }

      // Optional Playbook onCloseIteration hook (deterministic cleanup / custom artifacts)
      let customArtifacts: Readonly<Record<string, unknown>> | undefined;
      if (archivePolicy?.onCloseIteration) {
        const hookResult = await archivePolicy.onCloseIteration({
          pagesToArchive: leaving,
          copies,
          groups,
          remainingPages,
          iterations: snap.iterations,
          records: snap.records,
          collections: specs,
          playbook: snap.playbook,
          upsertRecord: async (col, id, data) => {
            await this.#records.upsertRecord(col, data, id);
          },
          deleteRecord: async (col, id) => {
            await this.#records.deleteRecord(col, id);
          },
        });
        if (hookResult.collections) {
          Object.assign(collectionsSnapshot, hookResult.collections);
        }
        if (hookResult.artifacts) {
          customArtifacts = hookResult.artifacts;
        }
      }

      const nextNumber =
        snap.iterations.reduce((max, it) => Math.max(max, it.number), 0) + 1;
      const closedAt = new Date().toISOString();
      const count = leaving.length + copies.length;
      const closedBy = this.#host.actor();
      const iteration: Iteration = {
        id: `iter-${crypto.randomUUID().slice(0, 8)}`,
        number: nextNumber,
        closedAt,
        ...(closedBy ? { closedBy } : {}),
        summary:
          summary?.trim() ||
          `Iteration #${nextNumber} (${count} page${count === 1 ? "" : "s"})`,
        pagesByPhase,
        phaseSnapshots,
        ...(Object.keys(collectionsSnapshot).length > 0
          ? { collections: collectionsSnapshot }
          : {}),
        ...(customArtifacts ? { artifacts: customArtifacts } : {}),
      };

      await this.#store.saveIteration(iteration);
      const gone = new Set(leaving.map((p) => p.slug));
      for (const slug of gone) await this.#store.deletePage(slug);
      // A new page with one of these slugs would otherwise get their links.
      for (const page of remainingPages) {
        const next = withoutLinksTo(gone, page);
        if (next !== page) await this.#store.savePage(next);
      }
      await this.#store.saveDependencyBaseline(
        recordClosedIteration(
          dependencyInput(snap, this.#playbooks),
          dependencyInput(await this.#store.getSnapshot(), this.#playbooks),
          await this.#store.getDependencyBaseline(),
          new Date().toISOString(),
        ),
      );

      this.#host.notify("workspace-updated", `Closed iteration #${nextNumber}`);
      return iteration;
    });
  }
}
