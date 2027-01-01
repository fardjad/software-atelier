import {
  applyMarkdownPatches,
  assertRevision,
  computePageRevision,
  type MarkdownPatchHunk,
  type Page,
  type PhaseId,
  pageArtifactId,
  startingPage,
} from "../../../model/index.ts";
import { recordSaved } from "../dependencies.ts";
import { type PageInput, preparePage } from "../prepare-page.ts";
import { pageDeleted, pageHappened } from "../what-happened.ts";
import type { PageHost } from "./ports/host.ts";
import type { PagePlaybooks } from "./ports/playbooks.ts";
import type { PageStore } from "./ports/store.ts";

export class SavePage {
  readonly #store: PageStore;
  readonly #host: PageHost;
  readonly #playbooks: PagePlaybooks;

  constructor(ports: {
    readonly store: PageStore;
    readonly host: PageHost;
    readonly playbooks: PagePlaybooks;
  }) {
    this.#store = ports.store;
    this.#host = ports.host;
    this.#playbooks = ports.playbooks;
  }

  async upsertPage(
    input: PageInput & {
      /** Reject the write unless this is still the stored revision. */
      readonly ifRevision?: string;
    },
  ): Promise<Page> {
    return this.#host.change(async () => {
      const snap = await this.#store.getSnapshot();
      const existing = snap.pages.find((p) => p.slug === input.slug);
      assertRevision(
        `Page "${input.slug}"`,
        input.ifRevision,
        existing ? computePageRevision(existing) : null,
      );
      const page = preparePage(input, existing, this.#host.actor());
      await this.#store.savePage(page);
      await recordSaved(this.#store, this.#playbooks, snap, [
        pageArtifactId(page.slug),
      ]);
      this.#host.notify("page-updated", pageHappened(page, existing));
      return { ...page, revision: computePageRevision(page) };
    });
  }

  async patchPage(
    slug: string,
    hunks: readonly MarkdownPatchHunk[],
    options: { readonly ifRevision?: string } = {},
  ): Promise<{
    readonly page: Page;
    readonly applied: number;
  }> {
    return this.#host.change(async () => {
      const existing = await this.#find(slug);
      assertRevision(
        `Page "${slug}"`,
        options.ifRevision,
        computePageRevision(existing),
      );
      const result = applyMarkdownPatches(existing.body, hunks);
      const saved = await this.upsertPage({
        slug: existing.slug,
        phase: existing.phase,
        pageType: existing.pageType,
        order: existing.order,
        parentSlug: existing.parentSlug ?? null,
        dependsOn: existing.dependsOn ?? [],
        title: existing.title,
        summary: existing.summary,
        ...(existing.guidance ? { guidance: existing.guidance } : {}),
        body: result.body,
        ...(options.ifRevision !== undefined
          ? { ifRevision: options.ifRevision }
          : {}),
      });
      return { page: saved, applied: result.hunksApplied };
    });
  }

  async movePage(input: {
    readonly slug: string;
    readonly phase: PhaseId;
    readonly parentSlug?: string | null;
    readonly order?: number;
  }): Promise<Page> {
    return this.#host.change(async () => {
      const existing = await this.#find(input.slug);
      return this.upsertPage({
        slug: existing.slug,
        phase: input.phase,
        pageType: existing.pageType,
        order: input.order ?? existing.order,
        parentSlug:
          input.parentSlug !== undefined
            ? input.parentSlug
            : (existing.parentSlug ?? null),
        dependsOn: existing.dependsOn ?? [],
        title: existing.title,
        summary: existing.summary,
        ...(existing.guidance ? { guidance: existing.guidance } : {}),
        body: existing.body,
      });
    });
  }

  async deletePage(slug: string): Promise<void> {
    return this.#host.change(async () => {
      const page = await this.#find(slug);
      await this.#store.deletePage(slug);
      this.#host.notify("page-updated", pageDeleted(page));
    });
  }

  async scaffoldMissingTemplates(
    phaseFilter?: PhaseId,
  ): Promise<readonly Page[]> {
    return this.#host.change(async () => {
      const snap = await this.#store.getSnapshot();
      const existingSlugs = new Set(snap.pages.map((p) => p.slug));
      const enabled = new Set(snap.initiative.enabledPhases);
      const created: Page[] = [];
      const now = new Date().toISOString();

      const missing = snap.templates.filter(
        (tpl) =>
          tpl.autoScaffold &&
          (phaseFilter
            ? tpl.defaultPhase === phaseFilter
            : enabled.has(tpl.defaultPhase)) &&
          !existingSlugs.has(tpl.defaultSlug),
      );
      const slugs = new Set([
        ...existingSlugs,
        ...missing.map((tpl) => tpl.defaultSlug),
      ]);
      for (const tpl of missing) {
        const page = startingPage(tpl, slugs, now, this.#host.actor());
        await this.#store.savePage(page);
        created.push(page);
      }

      if (created.length > 0) {
        await recordSaved(
          this.#store,
          this.#playbooks,
          snap,
          created.map((p) => pageArtifactId(p.slug)),
        );
        for (const page of created) {
          this.#host.notify("page-updated", pageHappened(page, undefined));
        }
      }
      return created;
    });
  }

  async #find(slug: string): Promise<Page> {
    const { pages } = await this.#store.getSnapshot();
    const page = pages.find((p) => p.slug === slug);
    if (!page) throw new Error(`Page "${slug}" not found`);
    return page;
  }
}
