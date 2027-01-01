import MiniSearch from "minisearch";
import type { ArtifactEdge } from "./artifact-graph.ts";
import {
  type CollectionRecordsMap,
  type CollectionSpec,
  recordAnchor,
  recordArtifactId,
} from "./collections.ts";
import { type DocsExplorerReport, headingNamer } from "./docs.ts";
import {
  type Iteration,
  listIterationPages,
  type Page,
  type PhaseId,
} from "./initiative.ts";

/** What search reads of a comment. */
export interface SearchableComment {
  readonly id: string;
  readonly phase: PhaseId;
  readonly status: string;
  readonly body: string;
  readonly target: {
    readonly kind: string;
    readonly id: string;
    readonly label?: string;
    readonly textSelection?: { readonly quote: string };
  };
  readonly context?: { readonly selfDev: boolean };
}

export interface SearchableInitiative {
  readonly initiativeId: string;
  readonly pages: readonly Page[];
  readonly records?: CollectionRecordsMap;
  /** Says on which page a record is shown, if it is a part of one. */
  readonly edges?: readonly ArtifactEdge[];
  readonly collections?: readonly CollectionSpec[];
  readonly comments: readonly SearchableComment[];
  readonly iterations?: readonly Iteration[];
  readonly iterationSearchEntries?: Readonly<
    Record<string, readonly IterationSearchEntry[]>
  >;
}

/** Text from an iteration's artifacts that its Playbook wants people to find. */
export interface IterationSearchEntry {
  /** A path segment, unique within the iteration. */
  readonly id: string;
  readonly title: string;
  readonly body: string;
}

export type CoreSearchRecordKind =
  "docs" | "page" | "record" | "comment" | "iteration";

export type SearchRecordKind = CoreSearchRecordKind | (string & {});

export interface SearchRecord {
  readonly id: string;
  readonly kind: SearchRecordKind;
  readonly collection?: string;
  readonly groupKey: string;
  readonly title: string;
  readonly sectionTitle?: string;
  readonly body: string;
  readonly path: string;
  readonly initiativeId?: string;
  readonly phase?: PhaseId;
  readonly pageSlug?: string;
  readonly ancestorSlugs?: readonly string[];
  readonly docsPath?: string;
  readonly artifactSection?: string;
  readonly anchorId?: string;
}

export interface SearchScopeFilter {
  readonly scope?: "all" | "docs" | "workspace";
  readonly pathPrefix?: string;
  readonly phase?: PhaseId;
  readonly pageSlug?: string;
  readonly subtreeSlug?: string;
  readonly kinds?: readonly SearchRecordKind[];
  readonly collection?: string;
  readonly limit?: number;
}

export interface SearchHit {
  readonly id: string;
  readonly kind: SearchRecordKind;
  readonly collection?: string;
  readonly groupKey: string;
  readonly title: string;
  readonly sectionTitle?: string;
  readonly path: string;
  readonly snippet: string;
  readonly score: number;
  readonly initiativeId?: string;
  readonly phase?: PhaseId;
  readonly pageSlug?: string;
  readonly docsPath?: string;
  readonly artifactSection?: string;
  readonly anchorId?: string;
}

export interface SearchResultGroup {
  readonly groupKey: string;
  readonly kind: SearchRecordKind;
  readonly collection?: string;
  readonly title: string;
  readonly path: string;
  readonly topScore: number;
  readonly hits: readonly SearchHit[];
}

interface MarkdownSectionChunk {
  readonly heading: string;
  readonly anchorId?: string;
  readonly body: string;
}

function splitMarkdownIntoSections(markdown: string): MarkdownSectionChunk[] {
  const lines = markdown.split(/\r?\n/);
  const chunks: MarkdownSectionChunk[] = [];
  let currentHeading = "";
  let currentLines: string[] = [];
  let inFence = false;
  const nameOf = headingNamer();
  let anchorId: string | undefined;

  const flush = () => {
    const body = currentLines.join("\n").trim();
    if (!body && !currentHeading) return;
    chunks.push({
      heading: currentHeading,
      ...(anchorId ? { anchorId } : {}),
      body,
    });
    currentLines = [];
  };

  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      currentLines.push(line);
      continue;
    }
    const headingMatch = !inFence ? line.match(/^(#{1,4})\s+(.+?)\s*$/) : null;
    if (headingMatch?.[1] && headingMatch[2]) {
      flush();
      currentHeading = headingMatch[2].trim();
      // A smaller heading has no link of its own, so it uses the one above.
      if (headingMatch[1].length < 4) anchorId = nameOf(currentHeading);
    } else {
      currentLines.push(line);
    }
  }
  flush();

  if (chunks.length === 0 && markdown.trim()) {
    chunks.push({ heading: "", body: markdown.trim() });
  }
  return chunks;
}

function computeAncestorSlugs(
  slug: string,
  bySlug: ReadonlyMap<string, Page>,
): string[] {
  const ancestors: string[] = [];
  const seen = new Set<string>([slug]);
  let cur = bySlug.get(slug)?.parentSlug;
  while (cur && !seen.has(cur)) {
    ancestors.push(cur);
    seen.add(cur);
    cur = bySlug.get(cur)?.parentSlug;
  }
  return ancestors;
}

export function buildSearchRecords(input: {
  readonly docs?: DocsExplorerReport | null;
  readonly initiative?: SearchableInitiative | null;
}): SearchRecord[] {
  const records: SearchRecord[] = [];

  // 1. Repo documentation files (`docs/`)
  if (input.docs?.configured) {
    for (const file of input.docs.documents) {
      if (file.excludeFromSearch) continue;
      const chunks = splitMarkdownIntoSections(file.body);
      chunks.forEach((chunk, idx) => {
        records.push({
          id: `doc:${file.path}:${idx}`,
          kind: "docs",
          groupKey: `doc:${file.path}`,
          title: file.title,
          ...(chunk.heading ? { sectionTitle: chunk.heading } : {}),
          body: chunk.body,
          path: `docs/${file.path}`,
          docsPath: file.path,
          ...(chunk.anchorId ? { anchorId: chunk.anchorId } : {}),
        });
      });
    }
  }

  const ws = input.initiative;
  if (!ws) return records;

  // 2. Core Pages
  const pageBySlug = new Map(ws.pages.map((p) => [p.slug, p]));
  for (const page of ws.pages) {
    const ancestors = computeAncestorSlugs(page.slug, pageBySlug);
    const chunks = splitMarkdownIntoSections(page.body);
    if (chunks.length === 0) {
      records.push({
        id: `page:${ws.initiativeId}:${page.slug}:0`,
        kind: "page",
        groupKey: `page:${ws.initiativeId}:${page.slug}`,
        title: page.title,
        body: page.summary,
        path: `${page.phase}/${page.slug}`,
        initiativeId: ws.initiativeId,
        phase: page.phase,
        pageSlug: page.slug,
        ancestorSlugs: ancestors,
      });
    } else {
      chunks.forEach((chunk, idx) => {
        records.push({
          id: `page:${ws.initiativeId}:${page.slug}:${idx}`,
          kind: "page",
          groupKey: `page:${ws.initiativeId}:${page.slug}`,
          title: page.title,
          ...(chunk.heading ? { sectionTitle: chunk.heading } : {}),
          body:
            idx === 0 && page.summary
              ? `${page.summary}\n${chunk.body}`
              : chunk.body,
          path: `${page.phase}/${page.slug}`,
          initiativeId: ws.initiativeId,
          phase: page.phase,
          pageSlug: page.slug,
          ancestorSlugs: ancestors,
          ...(chunk.anchorId ? { anchorId: chunk.anchorId } : {}),
        });
      });
    }
  }

  // 3. Generic Playbook Record Collections
  const specById = new Map(
    (ws.collections ?? []).map((spec) => [spec.id, spec]),
  );
  // Its page shows a part, and a view of its collection shows any other record.
  const shownOn = new Map(
    (ws.edges ?? [])
      .filter((e) => e.isPart && e.to.startsWith("page:"))
      .map((e) => [e.from, e.to.slice("page:".length)]),
  );
  for (const [colId, list] of Object.entries(ws.records ?? {})) {
    const spec = specById.get(colId);
    for (const rec of list) {
      const summary = spec?.summarize(rec.data, rec.id);
      const title = summary?.title || `${colId}:${rec.id}`;
      const body = summary?.searchText || JSON.stringify(rec.data);
      const phase = summary?.phase ?? spec?.phase;
      const pageSlug = shownOn.get(recordArtifactId(colId, rec.id));
      records.push({
        id: `record:${ws.initiativeId}:${colId}:${rec.id}`,
        kind: "record",
        collection: colId,
        groupKey: `record:${ws.initiativeId}:${colId}:${rec.id}`,
        title,
        ...(summary?.sectionTitle
          ? { sectionTitle: summary.sectionTitle }
          : {}),
        body,
        path: phase ? `${phase}/${colId}/${rec.id}` : `${colId}/${rec.id}`,
        initiativeId: ws.initiativeId,
        ...(phase ? { phase } : {}),
        ...(pageSlug ? { pageSlug } : {}),
        artifactSection: colId,
        anchorId: recordAnchor(rec.id),
      });
    }
  }

  // 4. Core Comments
  for (const c of ws.comments) {
    if (c.context?.selfDev) continue;
    records.push({
      id: `comment:${ws.initiativeId}:${c.id}`,
      kind: "comment",
      groupKey: `comment:${ws.initiativeId}:${c.id}`,
      title: c.target.label ?? c.target.id,
      sectionTitle: `Comment (${c.status})`,
      body: [c.body, c.target.textSelection?.quote ?? ""]
        .filter(Boolean)
        .join("\n"),
      path: `${c.phase}/comments/${c.id}`,
      initiativeId: ws.initiativeId,
      phase: c.phase,
      ...(c.target.kind === "page" ? { pageSlug: c.target.id } : {}),
    });
  }

  // 5. Iterations
  for (const iter of ws.iterations ?? []) {
    ws.iterationSearchEntries?.[iter.id]?.forEach((entry) => {
      const key = `iteration:${ws.initiativeId}:${iter.id}:${entry.id}`;
      records.push({
        id: key,
        kind: "iteration",
        groupKey: key,
        title: `Iteration #${iter.number} · ${entry.title}`,
        body: entry.body,
        path: `iterations/${iter.id}/${entry.id}`,
        initiativeId: ws.initiativeId,
        artifactSection: "iterations",
        anchorId: iter.id,
      });
    });
    const iterPages = listIterationPages(iter);
    for (const p of iterPages) {
      const chunks = splitMarkdownIntoSections(p.body);
      if (chunks.length === 0) {
        records.push({
          id: `iteration:${ws.initiativeId}:${iter.id}:${p.slug}:0`,
          kind: "iteration",
          groupKey: `iteration:${ws.initiativeId}:${iter.id}:${p.slug}`,
          title: `Iteration #${iter.number} · ${p.title}`,
          body: `${iter.summary}\n${p.summary}`,
          path: `iterations/${iter.id}/${p.phase}/${p.slug}`,
          initiativeId: ws.initiativeId,
          phase: p.phase,
          pageSlug: p.slug,
          artifactSection: "iterations",
          anchorId: `${iter.id}:${p.slug}`,
        });
      } else {
        chunks.forEach((chunk, idx) => {
          records.push({
            id: `iteration:${ws.initiativeId}:${iter.id}:${p.slug}:${idx}`,
            kind: "iteration",
            groupKey: `iteration:${ws.initiativeId}:${iter.id}:${p.slug}`,
            title: `Iteration #${iter.number} · ${p.title}`,
            ...(chunk.heading ? { sectionTitle: chunk.heading } : {}),
            body: idx === 0 ? `${p.summary}\n${chunk.body}` : chunk.body,
            path: `iterations/${iter.id}/${p.phase}/${p.slug}`,
            initiativeId: ws.initiativeId,
            phase: p.phase,
            pageSlug: p.slug,
            artifactSection: "iterations",
            anchorId: `${iter.id}:${p.slug}`,
          });
        });
      }
    }
  }

  return records;
}

function normalizePrefix(prefix: string): string {
  return prefix.replace(/^\/+|\/+$/g, "").replace(/^docs\//, "");
}

function matchesScope(
  record: SearchRecord,
  filter: SearchScopeFilter,
): boolean {
  if (filter.scope === "docs" && record.kind !== "docs") return false;
  if (filter.scope === "workspace" && record.kind === "docs") return false;

  if (filter.pathPrefix) {
    const norm = normalizePrefix(filter.pathPrefix);
    const targetPath =
      record.kind === "docs" ? (record.docsPath ?? "") : record.path;
    if (
      targetPath !== norm &&
      !targetPath.startsWith(`${norm}/`) &&
      !record.path.startsWith(filter.pathPrefix)
    ) {
      return false;
    }
  }

  if (filter.phase && record.phase !== filter.phase) return false;
  if (filter.pageSlug && record.pageSlug !== filter.pageSlug) return false;
  if (filter.subtreeSlug) {
    const isMatch =
      record.pageSlug === filter.subtreeSlug ||
      (record.ancestorSlugs?.includes(filter.subtreeSlug) ?? false);
    if (!isMatch) return false;
  }
  if (filter.collection && record.collection !== filter.collection) {
    return false;
  }
  if (filter.kinds && filter.kinds.length > 0) {
    const allowed = new Set<string>(filter.kinds);
    const matchesKind =
      allowed.has(record.kind) ||
      (record.collection !== undefined && allowed.has(record.collection));
    if (!matchesKind) return false;
  }

  return true;
}

function buildSnippet(text: string, query: string, maxLen = 180): string {
  const compact = text.replace(/\s+/g, " ").trim();
  if (!compact) return "";
  if (compact.length <= maxLen) return compact;
  const terms = query
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t.length >= 2);
  const lower = compact.toLowerCase();
  let matchIdx = -1;
  for (const term of terms) {
    const idx = lower.indexOf(term);
    if (idx >= 0 && (matchIdx < 0 || idx < matchIdx)) {
      matchIdx = idx;
    }
  }
  if (matchIdx < 0) return `${compact.slice(0, maxLen - 1)}…`;
  const start = Math.max(0, matchIdx - Math.floor(maxLen / 3));
  const end = Math.min(compact.length, start + maxLen);
  const prefix = start > 0 ? "…" : "";
  const suffix = end < compact.length ? "…" : "";
  return `${prefix}${compact.slice(start, end)}${suffix}`;
}

export class AtelierSearchIndex {
  readonly #records: readonly SearchRecord[];
  readonly #byId: ReadonlyMap<string, SearchRecord>;
  readonly #mini: MiniSearch<SearchRecord>;

  constructor(records: readonly SearchRecord[]) {
    this.#records = records;
    this.#byId = new Map(records.map((r) => [r.id, r]));
    this.#mini = new MiniSearch<SearchRecord>({
      fields: ["title", "sectionTitle", "body", "path"],
      storeFields: ["id"],
      searchOptions: {
        boost: { title: 4, sectionTitle: 2.5, path: 1.5, body: 1 },
        fuzzy: 0.15,
        prefix: true,
      },
    });
    this.#mini.addAll(records);
  }

  get size(): number {
    return this.#records.length;
  }

  search(query: string, filter: SearchScopeFilter = {}): readonly SearchHit[] {
    const trimmed = query.trim();
    const limit = filter.limit ?? 40;
    if (!trimmed) {
      return this.#records
        .filter((r) => matchesScope(r, filter))
        .slice(0, limit)
        .map((r) => ({
          id: r.id,
          kind: r.kind,
          ...(r.collection ? { collection: r.collection } : {}),
          groupKey: r.groupKey,
          title: r.title,
          ...(r.sectionTitle ? { sectionTitle: r.sectionTitle } : {}),
          path: r.path,
          snippet: buildSnippet(r.body, "", 160),
          score: 1,
          ...(r.initiativeId ? { initiativeId: r.initiativeId } : {}),
          ...(r.phase ? { phase: r.phase } : {}),
          ...(r.pageSlug ? { pageSlug: r.pageSlug } : {}),
          ...(r.docsPath ? { docsPath: r.docsPath } : {}),
          ...(r.artifactSection ? { artifactSection: r.artifactSection } : {}),
          ...(r.anchorId ? { anchorId: r.anchorId } : {}),
        }));
    }

    const raw = this.#mini.search(trimmed, {
      filter: (found) => {
        const rec = this.#byId.get(String(found.id));
        return rec ? matchesScope(rec, filter) : false;
      },
    });

    const hits: SearchHit[] = [];
    for (const item of raw) {
      const rec = this.#byId.get(String(item.id));
      if (!rec) continue;
      hits.push({
        id: rec.id,
        kind: rec.kind,
        ...(rec.collection ? { collection: rec.collection } : {}),
        groupKey: rec.groupKey,
        title: rec.title,
        ...(rec.sectionTitle ? { sectionTitle: rec.sectionTitle } : {}),
        path: rec.path,
        snippet: buildSnippet(rec.body, trimmed, 180),
        score: item.score,
        ...(rec.initiativeId ? { initiativeId: rec.initiativeId } : {}),
        ...(rec.phase ? { phase: rec.phase } : {}),
        ...(rec.pageSlug ? { pageSlug: rec.pageSlug } : {}),
        ...(rec.docsPath ? { docsPath: rec.docsPath } : {}),
        ...(rec.artifactSection
          ? { artifactSection: rec.artifactSection }
          : {}),
        ...(rec.anchorId ? { anchorId: rec.anchorId } : {}),
      });
      if (hits.length >= limit) break;
    }

    return hits;
  }

  searchGrouped(
    query: string,
    filter: SearchScopeFilter = {},
  ): readonly SearchResultGroup[] {
    const hits = this.search(query, filter);
    const byGroup = new Map<string, SearchHit[]>();
    for (const hit of hits) {
      const list = byGroup.get(hit.groupKey) ?? [];
      list.push(hit);
      byGroup.set(hit.groupKey, list);
    }
    return Array.from(byGroup.entries())
      .map(([groupKey, groupHits]) => {
        const first = groupHits[0];
        return {
          groupKey,
          kind: first?.kind ?? "page",
          ...(first?.collection ? { collection: first.collection } : {}),
          title: first?.title ?? groupKey,
          path: first?.path ?? "",
          topScore: first?.score ?? 0,
          hits: groupHits,
        };
      })
      .sort((a, b) => b.topScore - a.topScore);
  }
}
