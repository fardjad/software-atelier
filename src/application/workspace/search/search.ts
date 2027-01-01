/** Search in docs, pages, records, comments, and iterations. */
import {
  AtelierSearchIndex,
  buildSearchRecords,
  type DocsExplorerReport,
  type SearchHit,
  type SearchResultGroup,
  type SearchScopeFilter,
} from "../../../model/index.ts";
import type { SearchContent } from "./ports/content.ts";
import type { SearchPlaybooks } from "./ports/playbooks.ts";

export class Search {
  readonly #content: SearchContent;
  readonly #playbooks: SearchPlaybooks;

  constructor(ports: {
    readonly content: SearchContent;
    readonly playbooks: SearchPlaybooks;
  }) {
    this.#content = ports.content;
    this.#playbooks = ports.playbooks;
  }

  async search(
    query: string,
    filter: SearchScopeFilter = {},
    docsReport?: DocsExplorerReport | null,
  ): Promise<{
    readonly hits: readonly SearchHit[];
    readonly groups: readonly SearchResultGroup[];
  }> {
    const snap = await this.#content.snapshot();
    const records = buildSearchRecords({
      docs: docsReport ?? null,
      initiative: {
        initiativeId: snap.initiative.id,
        pages: snap.pages,
        records: snap.records,
        edges: snap.drift.edges,
        collections: this.#playbooks.activeCollections(snap.playbook.id),
        comments: snap.comments,
        iterations: snap.iterations,
        ...(snap.iterationSearchEntries
          ? { iterationSearchEntries: snap.iterationSearchEntries }
          : {}),
      },
    });
    const index = new AtelierSearchIndex(records);
    return {
      hits: index.search(query, filter),
      groups: index.searchGrouped(query, filter),
    };
  }
}
