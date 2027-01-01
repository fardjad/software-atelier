import {
  type ArchiveReason,
  type ArtifactId,
  checkUnarchiveChoice,
  type GroupsOf,
  type Iteration,
  listIterationPages,
  normalizeEnabledPhases,
  type Page,
  type PhaseId,
  pageArtifactId,
  type ReturningGroup,
  recordUnarchived,
  type UnarchiveChoice,
  type UnarchiveResult,
} from "../../../model/index.ts";
import { dependencyInput } from "../dependencies.ts";
import type { UnarchiveContent, UnarchiveState } from "./ports/content.ts";
import type { UnarchiveHost } from "./ports/host.ts";
import type { UnarchivePlaybooks } from "./ports/playbooks.ts";
import type { UnarchiveStore } from "./ports/store.ts";

export type UnarchiveInput = (
  | {
      /** The slugs of archived pages. Their whole groups come back. */
      readonly pages: readonly string[];
    }
  | {
      /** The id of an iteration. Everything in it comes back. */
      readonly iteration: string;
    }
) & {
  /** Where the user decided to take a reason back, in the form of the Playbook. */
  readonly basis?: unknown;
};

export interface Unarchived {
  /** The slugs of the pages that are in their phases again. */
  readonly pages: readonly string[];
  /** The numbers of the iterations that they come from. */
  readonly iterations: readonly number[];
  /** The numbers of the iterations that had nothing left, and that are gone. */
  readonly removed: readonly number[];
}

/** What would come back, to ask somebody first. */
export interface UnarchivePreview {
  readonly groups: readonly ReturningGroup[];
  readonly pages: readonly Pick<Page, "slug" | "title" | "phase">[];
  /** The reasons that would be taken back. */
  readonly reasons: readonly ArchiveReason[];
}

const NOTHING = "Nothing was changed.";

export class Unarchive {
  readonly #store: UnarchiveStore;
  readonly #content: UnarchiveContent;
  readonly #host: UnarchiveHost;
  readonly #playbooks: UnarchivePlaybooks;

  constructor(ports: {
    readonly store: UnarchiveStore;
    readonly content: UnarchiveContent;
    readonly host: UnarchiveHost;
    readonly playbooks: UnarchivePlaybooks;
  }) {
    this.#store = ports.store;
    this.#content = ports.content;
    this.#host = ports.host;
    this.#playbooks = ports.playbooks;
  }

  /** Changes nothing. It fails if the pages cannot come back, and says why. */
  async preview(input: UnarchiveInput): Promise<UnarchivePreview> {
    const snap = await this.#content.snapshot();
    const choice = checkUnarchiveChoice(snap, input, this.#groupsOf(snap));
    return {
      groups: choice.groups,
      pages: choice.pages.map(({ page: { slug, title, phase } }) => ({
        ...{ slug, title, phase },
      })),
      reasons: reasonsIn(choice, snap.iterations),
    };
  }

  /** Brings pages back into their phases. Pages that belong together only come back together. */
  unarchive(input: UnarchiveInput): Promise<Unarchived> {
    return this.#host.changeSource(async () => {
      const snap = await this.#content.snapshot();
      const bundle = this.#playbooks.activeBundle(snap.playbook.id);
      const choice = checkUnarchiveChoice(snap, input, this.#groupsOf(snap));
      const author = await this.#host.author();
      const reasons = reasonsIn(choice, snap.iterations);
      if (reasons.length > 0 && !author.mayDecide) {
        throw new Error(
          `Only somebody with the permission \`decide\` can take back that something was archived with a reason: ${reasons.map((r) => r.page).join(", ")}. ${NOTHING}`,
        );
      }

      const back = choice.pages.map(({ page }) => page);
      const changed = new Map(
        [...choice.linked, ...back].map((p) => [p.slug, p]),
      );
      const kept = await bundle?.onUnarchive?.({
        ...author,
        pages: [
          ...snap.pages.map((p) => changed.get(p.slug) ?? p),
          ...back.filter((p) => !snap.pages.some((s) => s.slug === p.slug)),
        ],
        ...{ returning: choice.pages, groups: choice.groups },
        ...{ iterations: snap.iterations, remaining: choice.iterations },
        reasons,
        ...(input.basis === undefined ? {} : { basis: input.basis }),
        comments: snap.comments,
        records: snap.records,
        restoreRecord: (collection, id, data) =>
          this.#store.saveRecord(collection, {
            ...{ collection, id, data },
            updatedAt: new Date().toISOString(),
          }),
      });

      for (const page of changed.values()) await this.#store.savePage(page);
      await this.#showPhases(snap, [...new Set(back.map((p) => p.phase))]);
      const removed = await this.#saveIterations(
        snap.iterations,
        choice.iterations,
        kept,
      );
      await this.#saveBaseline(snap, choice);

      const numberOf = (id: string) =>
        snap.iterations.find((it) => it.id === id)?.number ?? 0;
      const iterations = [
        ...new Set(choice.groups.map((g) => numberOf(g.iteration))),
      ];
      this.#host.notify(
        "workspace-updated",
        `Unarchived ${back.length} page${back.length === 1 ? "" : "s"} from ${iterations.map((n) => `iteration #${n}`).join(", ")}`,
      );
      return { pages: back.map((p) => p.slug), iterations, removed };
    });
  }

  #groupsOf({ playbook }: UnarchiveState): GroupsOf {
    const bundle = this.#playbooks.activeBundle(playbook.id);
    return (iteration) => bundle?.archive?.groups?.(iteration) ?? [];
  }

  /** The UI would not show a page in a phase that is turned off. */
  async #showPhases(
    { playbook }: UnarchiveState,
    phases: readonly PhaseId[],
  ): Promise<void> {
    const initiative = await this.#store.getInitiative();
    const { enabledPhases } = initiative;
    if (phases.every((phase) => enabledPhases.includes(phase))) return;
    await this.#store.saveInitiative({
      ...initiative,
      enabledPhases: normalizeEnabledPhases(
        [...enabledPhases, ...phases],
        [...playbook.phases].sort((a, b) => a.order - b.order).map((p) => p.id),
        playbook.requiredPhases ?? [],
      ),
    });
  }

  /** Returns the numbers of the ones that are gone. */
  async #saveIterations(
    before: readonly Iteration[],
    remaining: readonly Iteration[],
    kept: UnarchiveResult = {},
  ): Promise<readonly number[]> {
    const removed: number[] = [];
    for (const old of before) {
      const left = remaining.find((it) => it.id === old.id);
      // A Playbook can also change one that no page left.
      if (!left && !kept[old.id]) continue;
      const iteration = left ?? old;
      const { isNeeded, ...changes } = kept[old.id] ?? {};
      if (left && listIterationPages(left).length === 0 && !isNeeded) {
        await this.#store.deleteIteration(old.id);
        removed.push(old.number);
      } else {
        await this.#store.saveIteration({ ...iteration, ...changes });
      }
    }
    return removed;
  }

  async #saveBaseline(
    snap: UnarchiveState,
    { pages }: UnarchiveChoice,
  ): Promise<void> {
    const backFrom = Map.groupBy(pages, (p) => p.iteration);
    const kept = snap.iterations.flatMap(({ id, closedAt, builtOn = {} }) => {
      const back = new Set<ArtifactId>(
        backFrom.get(id)?.map(({ page }) => pageArtifactId(page.slug)),
      );
      return back.size > 0 ? [{ closedAt, back, builtOn }] : [];
    });
    await this.#store.saveDependencyBaseline(
      recordUnarchived(
        dependencyInput(snap, this.#playbooks),
        dependencyInput(await this.#store.getSnapshot(), this.#playbooks),
        await this.#store.getDependencyBaseline(),
        kept,
        new Date().toISOString(),
      ),
    );
  }
}

/** The reasons of what comes back. */
const reasonsIn = (
  { groups }: UnarchiveChoice,
  iterations: readonly Iteration[],
): readonly ArchiveReason[] =>
  groups.flatMap(
    ({ id, iteration }) =>
      iterations
        .find((it) => it.id === iteration)
        ?.reasons?.filter((r) => r.page === id) ?? [],
  );
