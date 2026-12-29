import {
  type ArtifactId,
  type CollectionRecord,
  type CollectionSpec,
  type Comment,
  computePageRevision,
  computeRecordRevision,
  type Iteration,
  type Page,
  type PageTemplate,
  type PageType,
  type PhaseId,
  pageArtifactId,
  recordArtifactId,
} from "../../../model/index.ts";
import type { ReadableContent } from "./ports/content.ts";
import type { ContentPlaybooks } from "./ports/playbooks.ts";
import type { ContentStore } from "./ports/store.ts";

export interface CompactOutline {
  readonly initiative: {
    readonly id: string;
    readonly title: string;
    readonly goal: string;
    readonly playbookId: string;
    readonly enabledPhases: readonly PhaseId[];
  };
  readonly pages: readonly {
    readonly slug: string;
    readonly phase: PhaseId;
    readonly pageType: PageType;
    readonly title: string;
    readonly summary: string;
    readonly state: string;
  }[];
  readonly collections: Readonly<Record<string, number>>;
  readonly drift: {
    readonly driftedCount: number;
    readonly upToDateCount: number;
  };
  readonly iterations: number;
}

export class ReadContent {
  readonly #content: ReadableContent;
  readonly #store: ContentStore;
  readonly #playbooks: ContentPlaybooks;

  constructor(ports: {
    readonly content: ReadableContent;
    readonly store: ContentStore;
    readonly playbooks: ContentPlaybooks;
  }) {
    this.#content = ports.content;
    this.#store = ports.store;
    this.#playbooks = ports.playbooks;
  }

  async getOutline(): Promise<CompactOutline> {
    const snap = await this.#content.snapshot();
    const counts: Record<string, number> = {};
    for (const [col, list] of Object.entries(snap.records)) {
      counts[col] = list.length;
    }
    return {
      initiative: {
        id: snap.initiative.id,
        title: snap.initiative.title,
        goal: snap.initiative.goal,
        playbookId: snap.initiative.playbookId,
        enabledPhases: snap.initiative.enabledPhases,
      },
      pages: snap.pages.map((p) => ({
        slug: p.slug,
        phase: p.phase,
        pageType: p.pageType,
        ...(p.playbook ? { playbook: p.playbook } : {}),
        title: p.title,
        summary: p.summary,
        state: snap.pageStates[p.slug] ?? "open",
      })),
      collections: counts,
      drift: {
        driftedCount: snap.drift.driftedCount,
        upToDateCount: snap.drift.upToDateCount,
      },
      iterations: snap.iterations.length,
    };
  }

  async getContextFor(artifactId: string): Promise<{
    readonly artifact: unknown;
    readonly driftNode: unknown;
    readonly directUpstreams: readonly string[];
    readonly directDownstreams: readonly string[];
    readonly relatedComments: readonly Comment[];
  }> {
    const snap = await this.#content.snapshot();
    const normalizedId = artifactId.includes(":")
      ? artifactId
      : pageArtifactId(artifactId);
    const driftNode =
      snap.drift.nodes.find((n) => n.id === normalizedId) ?? null;

    let artifact: unknown = null;
    if (normalizedId.startsWith("page:")) {
      const slug = normalizedId.slice(5);
      artifact = snap.pages.find((p) => p.slug === slug) ?? null;
    } else if (normalizedId.startsWith("record:")) {
      const parts = normalizedId.split(":");
      const col = parts[1];
      const recId = parts.slice(2).join(":");
      if (col && recId) {
        artifact =
          (snap.records[col] ?? []).find((r) => r.id === recId) ?? null;
      }
    }

    const relatedComments = snap.comments.filter(
      (c) =>
        c.status !== "resolved" &&
        (c.target.id === artifactId ||
          c.target.id === normalizedId ||
          `page:${c.target.id}` === normalizedId),
    );

    return {
      artifact,
      // The rest of the node repeats what is already in this result.
      driftNode: driftNode && {
        drifted: driftNode.drifted,
        driftReasons: driftNode.driftReasons,
      },
      directUpstreams: driftNode?.directUpstreams ?? [],
      directDownstreams: driftNode?.directDownstreams ?? [],
      relatedComments,
    };
  }

  async listTemplates(): Promise<readonly PageTemplate[]> {
    const snap = await this.#content.snapshot();
    return snap.templates;
  }

  async listPages(phase?: PhaseId): Promise<readonly Page[]> {
    const snap = await this.#content.snapshot();
    return phase ? snap.pages.filter((p) => p.phase === phase) : snap.pages;
  }

  async getPage(slug: string): Promise<Page | null> {
    const snap = await this.#content.snapshot();
    return snap.pages.find((p) => p.slug === slug) ?? null;
  }

  async listRecords(
    collection: string,
    phase?: PhaseId,
  ): Promise<readonly CollectionRecord[]> {
    const snap = await this.#content.snapshot();
    const list = snap.records[collection] ?? [];
    if (!phase) return list;
    const spec = this.#playbooks
      .activeCollections(snap.playbook.id)
      .find((c) => c.id === collection);
    return list.filter((rec) => {
      const recPhase =
        spec?.summarize(rec.data, rec.id).phase ??
        (typeof rec.data.phase === "string" ? rec.data.phase : undefined);
      return recPhase === phase;
    });
  }

  /** The collections that the Playbook of this initiative defines. */
  async listCollections(): Promise<readonly CollectionSpec[]> {
    const { playbookId } = await this.#store.getInitiative();
    return this.#playbooks.activeCollections(playbookId);
  }

  async getRecord(
    collection: string,
    id: string,
  ): Promise<CollectionRecord | null> {
    return this.#store.getRecord(collection, id);
  }

  /** The ids of the artifacts that do not have the given revision any more. */
  async findChanged(
    revisions: Readonly<Record<ArtifactId, string>>,
  ): Promise<readonly ArtifactId[]> {
    const { pages, records } = await this.#content.snapshot();
    const current = new Map<ArtifactId, string>([
      ...pages.map(
        (p) => [pageArtifactId(p.slug), computePageRevision(p)] as const,
      ),
      ...Object.entries(records).flatMap(([collection, list]) =>
        list.map(
          (r) =>
            [
              recordArtifactId(collection, r.id),
              computeRecordRevision(r),
            ] as const,
        ),
      ),
    ]);
    return Object.keys(revisions).filter(
      (id) => current.get(id) !== revisions[id],
    );
  }

  async listIterations(): Promise<readonly Iteration[]> {
    const snap = await this.#content.snapshot();
    return snap.iterations;
  }
}
