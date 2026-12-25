import MiniSearch from "minisearch";
import type { Decision } from "./decisions.ts";
import type { Diagram } from "./diagrams.ts";
import { type DocsExplorerReport, slugifyHeading } from "./docs.ts";
import type {
  ArchivedIteration,
  BuildReport,
  Comment,
  DiscoverySource,
  ExecutablePlan,
  GlossaryTerm,
  PageDocument,
  PhaseId,
  Question,
} from "./workspace.ts";

export interface SearchableWorkspaceSnapshot {
  readonly activeInitiativeId: string;
  readonly pages: readonly PageDocument[];
  readonly decisions: readonly Decision[];
  readonly glossary: readonly GlossaryTerm[];
  readonly diagrams: readonly Diagram[];
  readonly questions: readonly Question[];
  readonly plan: ExecutablePlan | null;
  readonly sources: readonly DiscoverySource[];
  readonly comments: readonly Comment[];
  readonly iterations?: readonly ArchivedIteration[];
  readonly report?: BuildReport | null;
  readonly impactReport?: {
    readonly summary?: string;
    readonly measures?: readonly {
      readonly id: string;
      readonly metric: string;
      readonly target?: string;
      readonly observed?: string;
      readonly status?: string;
    }[];
  };
}

export type SearchRecordKind =
  | "doc"
  | "page"
  | "decision"
  | "glossary"
  | "diagram"
  | "question"
  | "plan-step"
  | "source"
  | "comment"
  | "iteration"
  | "report";

export interface SearchRecord {
  readonly id: string;
  readonly kind: SearchRecordKind;
  readonly groupKey: string;
  readonly title: string;
  readonly sectionTitle: string;
  readonly path: string;
  readonly body: string;
  readonly initiativeId?: string;
  readonly phase?: PhaseId;
  readonly pageSlug?: string;
  readonly ancestorSlugs: readonly string[];
  readonly docPath?: string;
  readonly folderPath?: string;
  readonly tags: readonly string[];
  readonly headingId?: string;
  readonly artifactSection?:
    | "sources"
    | "decisions"
    | "diagrams"
    | "glossary"
    | "plan"
    | "questions";
  readonly anchorId?: string;
}

export interface SearchScopeFilter {
  readonly scope?: "all" | "docs" | "workspace";
  /** Exact doc path (e.g. `user/reference/cli.md`). */
  readonly docPath?: string;
  /** Folder or path prefix within `docs/` (e.g. `user/how-to` or `maintainers`). */
  readonly docPathPrefix?: string;
  /** Optional frontmatter tag filter for docs. */
  readonly tag?: string;
  readonly initiativeId?: string;
  readonly phase?: PhaseId;
  /** Exact workspace page slug. */
  readonly pageSlug?: string;
  /** Page slug plus all nested descendant pages (`parentSlug` chain). */
  readonly treeSlug?: string;
  readonly kinds?: readonly SearchRecordKind[];
}

export interface SearchHit {
  readonly id: string;
  readonly kind: SearchRecordKind;
  readonly groupKey: string;
  readonly title: string;
  readonly sectionTitle: string;
  readonly path: string;
  readonly snippet: string;
  readonly score: number;
  readonly initiativeId?: string;
  readonly phase?: PhaseId;
  readonly pageSlug?: string;
  readonly docPath?: string;
  readonly folderPath?: string;
  readonly headingId?: string;
  readonly artifactSection?: SearchRecord["artifactSection"];
  readonly anchorId?: string;
}

export interface SearchResultGroup {
  readonly groupKey: string;
  readonly kind: SearchRecordKind;
  readonly title: string;
  readonly path: string;
  readonly topScore: number;
  readonly hits: readonly SearchHit[];
}

interface MarkdownSectionChunk {
  readonly headingId?: string;
  readonly sectionTitle: string;
  readonly body: string;
}

function splitMarkdownIntoSections(
  markdown: string,
  options: { readonly headingIdPrefix?: string } = {},
): MarkdownSectionChunk[] {
  const chunks: MarkdownSectionChunk[] = [];
  const lines = markdown.split(/\r?\n/);
  let currentTitle = "";
  let currentHeadingId: string | undefined;
  let currentLines: string[] = [];
  let inFence = false;
  let headingIndex = 0;
  const slugCounts = new Map<string, number>();

  const flush = () => {
    const text = currentLines.join("\n").trim();
    if (currentTitle || text.length > 0) {
      chunks.push({
        ...(currentHeadingId ? { headingId: currentHeadingId } : {}),
        sectionTitle: currentTitle,
        body: text,
      });
    }
  };

  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      currentLines.push(line);
      continue;
    }
    const match = !inFence ? line.match(/^(#{1,3})\s+(.+)$/) : null;
    if (match?.[1] && match[2]) {
      flush();
      const title = match[2].replace(/\s+#+\s*$/, "").trim();
      let headingId: string;
      if (options.headingIdPrefix) {
        headingId = `${options.headingIdPrefix}-h-${headingIndex}`;
      } else {
        const base = slugifyHeading(title) || `section-${headingIndex + 1}`;
        const seen = slugCounts.get(base) ?? 0;
        slugCounts.set(base, seen + 1);
        headingId = seen === 0 ? base : `${base}-${seen}`;
      }
      headingIndex += 1;
      currentTitle = title;
      currentHeadingId = headingId;
      currentLines = [];
    } else {
      currentLines.push(line);
    }
  }
  flush();

  return chunks.length > 0
    ? chunks
    : [{ sectionTitle: "", body: markdown.trim() }];
}

function computeAncestorSlugs(
  slug: string,
  bySlug: ReadonlyMap<string, PageDocument>,
): string[] {
  const ancestors: string[] = [];
  const visited = new Set<string>([slug]);
  let current = bySlug.get(slug);
  while (current?.parentSlug) {
    if (visited.has(current.parentSlug)) break;
    visited.add(current.parentSlug);
    ancestors.push(current.parentSlug);
    current = bySlug.get(current.parentSlug);
  }
  return ancestors;
}

export function buildSearchRecords(input: {
  readonly docs?: DocsExplorerReport | null;
  readonly snapshots?: readonly SearchableWorkspaceSnapshot[];
}): SearchRecord[] {
  const records: SearchRecord[] = [];

  if (input.docs?.configured) {
    for (const doc of input.docs.documents) {
      if (doc.excludeFromSearch) continue;
      const chunks = splitMarkdownIntoSections(doc.body);
      for (let i = 0; i < chunks.length; i += 1) {
        const chunk = chunks[i];
        if (!chunk) continue;
        records.push({
          id: `doc:${doc.path}#${i}`,
          kind: "doc",
          groupKey: `doc:${doc.path}`,
          title: doc.title,
          sectionTitle: chunk.sectionTitle,
          path: `docs/${doc.path}`,
          body: chunk.body,
          ancestorSlugs: [],
          docPath: doc.path,
          folderPath: doc.folderPath,
          tags: doc.tags,
          ...(chunk.headingId ? { headingId: chunk.headingId } : {}),
        });
      }
    }
  }

  for (const snap of input.snapshots ?? []) {
    const initiativeId = snap.activeInitiativeId;
    const bySlug = new Map<string, PageDocument>(
      snap.pages.map((p) => [p.slug, p]),
    );

    for (const page of snap.pages) {
      const ancestorSlugs = computeAncestorSlugs(page.slug, bySlug);
      const chunks = splitMarkdownIntoSections(page.body, {
        headingIdPrefix: page.slug,
      });
      for (let i = 0; i < chunks.length; i += 1) {
        const chunk = chunks[i];
        if (!chunk) continue;
        records.push({
          id: `page:${initiativeId}:${page.slug}#${i}`,
          kind: "page",
          groupKey: `page:${initiativeId}:${page.slug}`,
          title: page.title,
          sectionTitle: chunk.sectionTitle,
          path: `${page.phase}/${page.slug}`,
          body: `${i === 0 && page.summary ? `${page.summary}\n` : ""}${chunk.body}`,
          initiativeId,
          phase: page.phase,
          pageSlug: page.slug,
          ancestorSlugs,
          tags: [],
          ...(chunk.headingId ? { headingId: chunk.headingId } : {}),
        });
      }
    }

    for (const decision of snap.decisions) {
      records.push({
        id: `decision:${initiativeId}:${decision.id}`,
        kind: "decision",
        groupKey: `decision:${initiativeId}:${decision.id}`,
        title: decision.title,
        sectionTitle: decision.verdict,
        path: `discuss/decisions/${decision.id}`,
        body: `${decision.verdict}\n${decision.rationale}`,
        initiativeId,
        phase: "discuss",
        ancestorSlugs: [],
        tags: [],
        artifactSection: "decisions",
        anchorId: `decision-${decision.id}`,
      });
    }

    for (const term of snap.glossary) {
      records.push({
        id: `glossary:${initiativeId}:${term.id}`,
        kind: "glossary",
        groupKey: `glossary:${initiativeId}:${term.id}`,
        title: term.term,
        sectionTitle: term.area,
        path: `model/glossary/${term.area}`,
        body: term.definition,
        initiativeId,
        phase: "model",
        ancestorSlugs: [],
        tags: [],
        artifactSection: "glossary",
        anchorId: `glossary-${term.id}`,
      });
    }

    for (const diagram of snap.diagrams) {
      records.push({
        id: `diagram:${initiativeId}:${diagram.id}`,
        kind: "diagram",
        groupKey: `diagram:${initiativeId}:${diagram.id}`,
        title: diagram.title,
        sectionTitle: diagram.kind,
        path: `${diagram.phase}/diagrams/${diagram.id}`,
        body: `${diagram.description}\n${diagram.mermaidSource ?? ""}`,
        initiativeId,
        phase: diagram.phase,
        ancestorSlugs: [],
        tags: [],
        artifactSection: "diagrams",
        anchorId: `diagram-${diagram.id}`,
      });
    }

    for (const q of snap.questions) {
      records.push({
        id: `question:${initiativeId}:${q.id}`,
        kind: "question",
        groupKey: `question:${initiativeId}:${q.id}`,
        title: q.title || q.prompt,
        sectionTitle: q.status,
        path: `${q.phase}/questions/${q.id}`,
        body: [
          q.prompt,
          ...q.options.map((o) => `${o.label} ${o.description ?? ""}`),
          q.answer?.freeText ?? "",
        ].join("\n"),
        initiativeId,
        phase: q.phase,
        ancestorSlugs: [],
        tags: [],
        artifactSection: "questions",
        anchorId: `question-${q.id}`,
      });
    }

    for (const iter of snap.iterations ?? []) {
      const iterPages = [
        ...iter.problems,
        ...iter.decisionsAndBets,
        ...iter.modelAndDesign,
        ...iter.executedPlan,
      ];
      records.push({
        id: `iteration:${initiativeId}:${iter.id}`,
        kind: "iteration",
        groupKey: `iteration:${initiativeId}:${iter.id}`,
        title: `Iteration #${iter.number}`,
        sectionTitle: iter.reportStatus ?? "archived",
        path: `iterations/${iter.id}`,
        body: [
          iter.summary,
          iter.reportSummary ?? "",
          iter.impactSummary ?? "",
          ...iter.decisionIds,
          ...iter.executedStepTitles,
        ]
          .filter(Boolean)
          .join("\n"),
        initiativeId,
        ancestorSlugs: [],
        tags: [],
      });
      for (const p of iterPages) {
        records.push({
          id: `iteration-page:${initiativeId}:${iter.id}:${p.slug}`,
          kind: "iteration",
          groupKey: `iteration:${initiativeId}:${iter.id}`,
          title: `Iteration #${iter.number} · ${p.title}`,
          sectionTitle: p.phase,
          path: `iterations/${iter.id}/${p.slug}`,
          body: `${p.summary}\n${p.body}`,
          initiativeId,
          phase: p.phase,
          pageSlug: p.slug,
          ancestorSlugs: [],
          tags: [],
        });
      }
    }

    if (snap.report) {
      records.push({
        id: `report:${initiativeId}:build`,
        kind: "report",
        groupKey: `report:${initiativeId}:build`,
        title: `Build Report (${snap.report.status})`,
        sectionTitle: snap.report.status,
        path: "plan/report",
        body: [
          snap.report.summary,
          ...snap.report.builtItems,
          ...snap.report.deviations,
          ...snap.report.machineryImprovements,
        ].join("\n"),
        initiativeId,
        phase: "plan",
        ancestorSlugs: [],
        tags: [],
      });
    }

    if (snap.impactReport) {
      const measureText = (snap.impactReport.measures ?? [])
        .map((m) => `${m.metric} ${m.target ?? ""} ${m.observed ?? ""} ${m.status ?? ""}`)
        .join("\n");
      if (snap.impactReport.summary || measureText) {
        records.push({
          id: `report:${initiativeId}:impact`,
          kind: "report",
          groupKey: `report:${initiativeId}:impact`,
          title: "Impact Report & Measurements",
          sectionTitle: "impact",
          path: "impact-report",
          body: `${snap.impactReport.summary ?? ""}\n${measureText}`,
          initiativeId,
          ancestorSlugs: [],
          tags: [],
        });
      }
    }

    if (snap.plan) {
      for (const step of snap.plan.steps) {
        records.push({
          id: `plan-step:${initiativeId}:${step.id}`,
          kind: "plan-step",
          groupKey: `plan-step:${initiativeId}:${step.id}`,
          title: step.title,
          sectionTitle: step.status ?? "pending",
          path: `plan/steps/${step.id}`,
          body: `${step.description}\n${step.note ?? ""}`,
          initiativeId,
          phase: "plan",
          ancestorSlugs: [],
          tags: [],
          artifactSection: "plan",
          anchorId: `plan-step-${step.id}`,
        });
      }
    }

    for (const src of snap.sources) {
      records.push({
        id: `source:${initiativeId}:${src.id}`,
        kind: "source",
        groupKey: `source:${initiativeId}:${src.id}`,
        title: src.title,
        sectionTitle: src.kind,
        path: `discover/sources/${src.id}`,
        body: `${src.url ?? ""}\n${src.content}`,
        initiativeId,
        phase: "discover",
        ancestorSlugs: [],
        tags: [],
        artifactSection: "sources",
        anchorId: `source-${src.id}`,
      });
    }

    for (const comment of snap.comments) {
      const targetPageSlug =
        comment.target.kind === "page"
          ? comment.target.id
          : comment.target.kind === "text-selection"
            ? comment.target.textSelection?.pageSlug
            : undefined;
      const ancestorSlugs = targetPageSlug
        ? computeAncestorSlugs(targetPageSlug, bySlug)
        : [];
      records.push({
        id: `comment:${initiativeId}:${comment.id}`,
        kind: "comment",
        groupKey: `comment:${initiativeId}:${comment.id}`,
        title: comment.target.label ?? comment.target.id,
        sectionTitle: comment.status,
        path: `${comment.phase}/comments/${comment.id}`,
        body: comment.body,
        initiativeId,
        phase: comment.phase,
        ...(targetPageSlug ? { pageSlug: targetPageSlug } : {}),
        ancestorSlugs,
        tags: [],
      });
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
  if (filter.scope === "docs" && record.kind !== "doc") return false;
  if (filter.scope === "workspace" && record.kind === "doc") return false;

  if (filter.kinds && filter.kinds.length > 0) {
    if (!filter.kinds.includes(record.kind)) return false;
  }

  if (filter.docPath) {
    const target = normalizePrefix(filter.docPath);
    if (record.kind !== "doc" || record.docPath !== target) return false;
  }

  if (filter.docPathPrefix) {
    const prefix = normalizePrefix(filter.docPathPrefix);
    if (record.kind !== "doc" || !record.docPath) return false;
    if (record.docPath !== prefix && !record.docPath.startsWith(`${prefix}/`)) {
      return false;
    }
  }

  if (filter.tag) {
    if (!record.tags.includes(filter.tag)) return false;
  }

  if (filter.initiativeId) {
    if (record.initiativeId !== filter.initiativeId) return false;
  }

  if (filter.phase) {
    if (record.phase !== filter.phase) return false;
  }

  if (filter.pageSlug) {
    if (record.pageSlug !== filter.pageSlug) return false;
  }

  if (filter.treeSlug) {
    const inTree =
      record.pageSlug === filter.treeSlug ||
      record.ancestorSlugs.includes(filter.treeSlug);
    if (!inTree) return false;
  }

  return true;
}

function buildSnippet(text: string, query: string, maxLen = 180): string {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (!cleaned) return "";
  if (cleaned.length <= maxLen) return cleaned;

  const terms = query
    .toLowerCase()
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
  const lower = cleaned.toLowerCase();
  let matchIdx = -1;
  for (const term of terms) {
    const idx = lower.indexOf(term);
    if (idx !== -1 && (matchIdx === -1 || idx < matchIdx)) {
      matchIdx = idx;
    }
  }

  if (matchIdx === -1) {
    return `${cleaned.slice(0, maxLen).trimEnd()}...`;
  }

  const start = Math.max(0, matchIdx - 48);
  const end = Math.min(cleaned.length, start + maxLen);
  const prefix = start > 0 ? "..." : "";
  const suffix = end < cleaned.length ? "..." : "";
  return `${prefix}${cleaned.slice(start, end).trim()}${suffix}`;
}

export class AtelierSearchIndex {
  readonly #engine: MiniSearch<SearchRecord>;
  readonly #byId: Map<string, SearchRecord>;

  constructor(records: readonly SearchRecord[]) {
    this.#byId = new Map(records.map((r) => [r.id, r]));
    this.#engine = new MiniSearch<SearchRecord>({
      fields: ["title", "sectionTitle", "path", "body"],
      storeFields: ["id"],
      searchOptions: {
        boost: { title: 4, sectionTitle: 3, path: 2, body: 1 },
        prefix: true,
        fuzzy: 0.2,
      },
    });
    this.#engine.addAll(records);
  }

  search(
    query: string,
    filter: SearchScopeFilter = {},
    limit = 30,
  ): SearchHit[] {
    const trimmed = query.trim();
    if (!trimmed) return [];

    const rawResults = this.#engine.search(trimmed, {
      boost: { title: 4, sectionTitle: 3, path: 2, body: 1 },
      prefix: true,
      fuzzy: 0.2,
      filter: (result) => {
        const rec = this.#byId.get(String(result.id));
        return rec ? matchesScope(rec, filter) : false;
      },
    });

    const hits: SearchHit[] = [];
    for (const res of rawResults) {
      if (hits.length >= limit) break;
      const rec = this.#byId.get(String(res.id));
      if (!rec) continue;
      hits.push({
        id: rec.id,
        kind: rec.kind,
        groupKey: rec.groupKey,
        title: rec.title,
        sectionTitle: rec.sectionTitle,
        path: rec.path,
        snippet: buildSnippet(
          rec.body || rec.sectionTitle || rec.title,
          trimmed,
        ),
        score: res.score,
        ...(rec.initiativeId ? { initiativeId: rec.initiativeId } : {}),
        ...(rec.phase ? { phase: rec.phase } : {}),
        ...(rec.pageSlug ? { pageSlug: rec.pageSlug } : {}),
        ...(rec.docPath ? { docPath: rec.docPath } : {}),
        ...(rec.folderPath !== undefined ? { folderPath: rec.folderPath } : {}),
        ...(rec.headingId ? { headingId: rec.headingId } : {}),
        ...(rec.artifactSection
          ? { artifactSection: rec.artifactSection }
          : {}),
        ...(rec.anchorId ? { anchorId: rec.anchorId } : {}),
      });
    }
    return hits;
  }

  searchGrouped(
    query: string,
    filter: SearchScopeFilter = {},
    limit = 40,
  ): SearchResultGroup[] {
    const hits = this.search(query, filter, limit);
    const groups = new Map<string, SearchHit[]>();
    for (const hit of hits) {
      const list = groups.get(hit.groupKey);
      if (list) list.push(hit);
      else groups.set(hit.groupKey, [hit]);
    }
    const result: SearchResultGroup[] = [];
    for (const [groupKey, groupHits] of groups.entries()) {
      const first = groupHits[0];
      if (!first) continue;
      result.push({
        groupKey,
        kind: first.kind,
        title: first.title,
        path: first.path,
        topScore: first.score,
        hits: groupHits,
      });
    }
    return result;
  }
}
