import {
  Archive,
  ArrowDown,
  ArrowLeft,
  BarChart3,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Compass,
  Cpu,
  FileText,
  Lightbulb,
  Link2,
  ListChecks,
  Scale,
} from "lucide-react";
import { useMemo, useState } from "react";
import type {
  ArchivedIteration,
  ArchivedIterationPage,
  Decision,
  Diagram,
  EvaluatedImpactReport,
  PhaseId,
} from "../../../../model/index.ts";
import { MarkdownViewer } from "./MarkdownViewer.tsx";

interface IterationsHistoryViewProps {
  readonly iterations: readonly ArchivedIteration[];
  readonly decisions: readonly Decision[];
  readonly diagrams?: readonly Diagram[];
  readonly impactReport?: EvaluatedImpactReport;
  readonly selectedIterationId?: string;
  readonly selectedArchivePhase?: PhaseId;
  readonly selectedPageSlug?: string;
  readonly onNavigate?: (
    iterationId?: string,
    pageSlug?: string,
    archivePhase?: PhaseId,
  ) => void;
  readonly settledCount: number;
  readonly onCloseIteration?: () => void;
}

const PAGE_LINK_RE = /page:([a-zA-Z0-9_-]+)/g;

function extractLinkedSlugs(body: string): readonly string[] {
  const out = new Set<string>();
  for (const match of body.matchAll(PAGE_LINK_RE)) {
    if (match[1]) out.add(match[1]);
  }
  return [...out];
}

function StageConnector({ label }: { readonly label: string }) {
  return (
    <div className="flex items-center justify-center gap-2 py-1">
      <div className="at-border-subtle h-px flex-1 border-t border-dashed" />
      <span className="at-text-muted inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-wider">
        <ArrowDown className="h-3 w-3" />
        {label}
      </span>
      <div className="at-border-subtle h-px flex-1 border-t border-dashed" />
    </div>
  );
}

function StageCard({
  page,
  selected,
  connected,
  linkedCount,
  onHover,
  onSelect,
}: {
  readonly page: ArchivedIterationPage;
  readonly selected: boolean;
  readonly connected: boolean;
  readonly linkedCount: number;
  readonly onHover: (slug: string | null) => void;
  readonly onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onMouseEnter={() => onHover(page.slug)}
      onMouseLeave={() => onHover(null)}
      onClick={onSelect}
      className="at-subtle group flex flex-col justify-between border p-3 text-left transition hover:opacity-95"
      style={
        selected
          ? {
              borderColor: "var(--accent-bg)",
              backgroundColor: "var(--accent-subtle)",
              boxShadow: "0 0 0 1px var(--accent-bg)",
            }
          : connected
            ? {
                borderColor: "var(--positive-border)",
                backgroundColor: "var(--positive-subtle)",
              }
            : undefined
      }
    >
      <div>
        <div className="flex items-start justify-between gap-2">
          <span className="text-xs font-semibold leading-snug">{page.title}</span>
          <FileText className="at-text-muted mt-0.5 h-3.5 w-3.5 shrink-0 opacity-60 group-hover:opacity-100" />
        </div>
        {page.summary && (
          <p className="at-text-support mt-1 line-clamp-2 text-[11px] leading-relaxed">
            {page.summary}
          </p>
        )}
      </div>
      <div className="at-text-muted mt-2 flex items-center justify-between font-mono text-[10px]">
        <span>{page.slug}</span>
        {linkedCount > 0 && (
          <span className="inline-flex items-center gap-0.5">
            <Link2 className="h-2.5 w-2.5" />
            {linkedCount}
          </span>
        )}
      </div>
    </button>
  );
}

function IterationPipeline({
  iteration,
  decisionMap,
  impactReport,
  onOpenPage,
}: {
  readonly iteration: ArchivedIteration;
  readonly decisionMap: ReadonlyMap<string, Decision>;
  readonly impactReport?: EvaluatedImpactReport;
  readonly onOpenPage: (slug: string) => void;
}) {
  const [hoveredSlug, setHoveredSlug] = useState<string | null>(null);
  const [showAllDecisions, setShowAllDecisions] = useState(false);

  const allPages = useMemo(
    () => [
      ...iteration.problems,
      ...iteration.decisionsAndBets,
      ...iteration.modelAndDesign,
      ...iteration.executedPlan,
    ],
    [iteration],
  );

  // Bidirectional connection map between archived pages via `page:<slug>` links
  const connections = useMemo(() => {
    const slugSet = new Set(allPages.map((p) => p.slug));
    const map = new Map<string, Set<string>>();
    for (const p of allPages) {
      for (const target of extractLinkedSlugs(p.body)) {
        if (!slugSet.has(target) || target === p.slug) continue;
        if (!map.has(p.slug)) map.set(p.slug, new Set());
        if (!map.has(target)) map.set(target, new Set());
        map.get(p.slug)!.add(target);
        map.get(target)!.add(p.slug);
      }
    }
    return map;
  }, [allPages]);

  const connectedToSelected = hoveredSlug
    ? (connections.get(hoveredSlug) ?? new Set<string>())
    : new Set<string>();

  const resolvedDecisions = useMemo(() => {
    const list: Decision[] = [];
    for (const id of iteration.decisionIds) {
      const dec = decisionMap.get(id);
      if (dec) list.push(dec);
    }
    // Sort hard (one-way) decisions first
    return list.sort((a, b) =>
      a.reversalCost === b.reversalCost
        ? a.id.localeCompare(b.id)
        : a.reversalCost === "hard"
          ? -1
          : 1,
    );
  }, [iteration.decisionIds, decisionMap]);

  const visibleDecisions = showAllDecisions
    ? resolvedDecisions
    : resolvedDecisions.slice(0, 6);

  const recordedMeasures = (impactReport?.measures ?? []).filter(
    (m) => m.source === "recorded",
  );

  return (
    <div className="space-y-4">
      {/* Stage 1: Problems (Discover) */}
      <div className="at-border-subtle border-l-2 pl-4" style={{ borderLeftColor: "var(--warn-border)" }}>
        <div className="mb-2 flex items-center gap-2">
          <Compass className="h-3.5 w-3.5" style={{ color: "var(--warn-text)" }} />
          <h4 className="font-mono text-[11px] font-bold uppercase tracking-wider">
            1. Problems (Discover)
          </h4>
          <span className="at-text-muted font-mono text-[10px]">
            {iteration.problems.length} page{iteration.problems.length === 1 ? "" : "s"}
          </span>
        </div>
        {iteration.problems.length === 0 ? (
          <p className="at-text-muted text-xs">No discovery pages archived.</p>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {iteration.problems.map((p) => (
              <StageCard
                key={p.slug}
                page={p}
                selected={hoveredSlug === p.slug}
                connected={connectedToSelected.has(p.slug)}
                linkedCount={connections.get(p.slug)?.size ?? 0}
                onHover={setHoveredSlug}
                onSelect={() => onOpenPage(p.slug)}
              />
            ))}
          </div>
        )}
      </div>

      <StageConnector label="shaped into solutions & bets" />

      {/* Stage 2: Chosen Solutions & Decisions (Discuss & Decide) */}
      <div className="at-border-subtle border-l-2 pl-4" style={{ borderLeftColor: "var(--accent-bg)" }}>
        <div className="mb-2 flex items-center gap-2">
          <Lightbulb className="h-3.5 w-3.5" style={{ color: "var(--accent-text)" }} />
          <h4 className="font-mono text-[11px] font-bold uppercase tracking-wider">
            2. Chosen Solutions &amp; Key Decisions
          </h4>
          <span className="at-text-muted font-mono text-[10px]">
            {iteration.decisionsAndBets.length} solution{iteration.decisionsAndBets.length === 1 ? "" : "s"} · {resolvedDecisions.length} decision{resolvedDecisions.length === 1 ? "" : "s"}
          </span>
        </div>

        {iteration.decisionsAndBets.length > 0 && (
          <div className="mb-3 grid gap-2 sm:grid-cols-2">
            {iteration.decisionsAndBets.map((p) => (
              <StageCard
                key={p.slug}
                page={p}
                selected={hoveredSlug === p.slug}
                connected={connectedToSelected.has(p.slug)}
                linkedCount={connections.get(p.slug)?.size ?? 0}
                onHover={setHoveredSlug}
                onSelect={() => onOpenPage(p.slug)}
              />
            ))}
          </div>
        )}

        {resolvedDecisions.length > 0 && (
          <div className="space-y-2">
            <div className="at-text-muted flex items-center justify-between font-mono text-[10px] uppercase tracking-wider">
              <span className="inline-flex items-center gap-1 font-semibold">
                <Scale className="h-3 w-3" />
                Decisions &amp; Rationale (Why)
              </span>
              {resolvedDecisions.length > 6 && (
                <button
                  type="button"
                  onClick={() => setShowAllDecisions((v) => !v)}
                  className="underline hover:opacity-80"
                >
                  {showAllDecisions
                    ? "Show fewer"
                    : `Show all ${resolvedDecisions.length}`}
                </button>
              )}
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {visibleDecisions.map((dec) => (
                <div
                  key={dec.id}
                  className="at-subtle border p-2.5 text-xs"
                  style={
                    dec.reversalCost === "hard"
                      ? { borderLeftWidth: "3px", borderLeftColor: "var(--danger-border)" }
                      : undefined
                  }
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold leading-snug">
                      <span className="at-text-muted mr-1 font-mono text-[10px]">
                        {dec.id}
                      </span>
                      {dec.title}
                    </span>
                    <span
                      className="shrink-0 border px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase"
                      style={
                        dec.reversalCost === "hard"
                          ? {
                              backgroundColor: "var(--danger-subtle)",
                              borderColor: "var(--danger-border)",
                              color: "var(--danger-text)",
                            }
                          : undefined
                      }
                    >
                      {dec.reversalCost === "hard" ? "One-way" : "Cheap"}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] font-medium">
                    <span className="at-text-muted">Verdict:</span> {dec.verdict}
                  </p>
                  {dec.rationale && (
                    <p className="at-text-support mt-0.5 text-[11px]">
                      <span className="at-text-muted font-medium">Why:</span>{" "}
                      {dec.rationale}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Stage 3: Technical Design & Modeling (optional) */}
      {iteration.modelAndDesign.length > 0 && (
        <>
          <StageConnector label="modeled & designed into architecture" />
          <div className="at-border-subtle border-l-2 pl-4">
            <div className="mb-2 flex items-center gap-2">
              <Cpu className="at-text-muted h-3.5 w-3.5" />
              <h4 className="font-mono text-[11px] font-bold uppercase tracking-wider">
                3. Technical Design &amp; Modeling
              </h4>
              <span className="at-text-muted font-mono text-[10px]">
                {iteration.modelAndDesign.length} artifact{iteration.modelAndDesign.length === 1 ? "" : "s"}
              </span>
            </div>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {iteration.modelAndDesign.map((p) => (
                <StageCard
                  key={p.slug}
                  page={p}
                  selected={hoveredSlug === p.slug}
                  connected={connectedToSelected.has(p.slug)}
                  linkedCount={connections.get(p.slug)?.size ?? 0}
                  onHover={setHoveredSlug}
                  onSelect={() => onOpenPage(p.slug)}
                />
              ))}
            </div>
          </div>
        </>
      )}

      <StageConnector label="compiled into plan & executed" />

      {/* Stage 4: Plan & Execution */}
      <div className="at-border-subtle border-l-2 pl-4">
        <div className="mb-2 flex items-center gap-2">
          <ListChecks className="at-text-muted h-3.5 w-3.5" />
          <h4 className="font-mono text-[11px] font-bold uppercase tracking-wider">
            4. Plan &amp; Execution
          </h4>
          <span className="at-text-muted font-mono text-[10px]">
            {iteration.executedStepTitles.length} step{iteration.executedStepTitles.length === 1 ? "" : "s"} executed
          </span>
        </div>

        {iteration.executedPlan.length > 0 && (
          <div className="mb-2 grid gap-2 sm:grid-cols-2">
            {iteration.executedPlan.map((p) => (
              <StageCard
                key={p.slug}
                page={p}
                selected={hoveredSlug === p.slug}
                connected={connectedToSelected.has(p.slug)}
                linkedCount={connections.get(p.slug)?.size ?? 0}
                onHover={setHoveredSlug}
                onSelect={() => onOpenPage(p.slug)}
              />
            ))}
          </div>
        )}

        {iteration.executedStepTitles.length > 0 && (
          <ul className="at-subtle space-y-1 border p-3 text-xs">
            {iteration.executedStepTitles.map((title) => (
              <li key={title} className="flex items-start gap-2">
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
                <span>{title}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <StageConnector label="verified & measured" />

      {/* Stage 5: Build Results & Measurements */}
      <div
        className="at-border-subtle border-l-2 pl-4"
        style={{ borderLeftColor: "var(--positive-border)" }}
      >
        <div className="mb-2 flex items-center gap-2">
          <BarChart3 className="h-3.5 w-3.5" style={{ color: "var(--positive-text)" }} />
          <h4 className="font-mono text-[11px] font-bold uppercase tracking-wider">
            5. Build Results &amp; Measurements
          </h4>
          {iteration.reportStatus && (
            <span
              className="border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase"
              style={
                iteration.reportStatus === "passed"
                  ? {
                      backgroundColor: "var(--positive-subtle)",
                      borderColor: "var(--positive-border)",
                      color: "var(--positive-text)",
                    }
                  : {
                      backgroundColor: "var(--warn-subtle)",
                      borderColor: "var(--warn-border)",
                      color: "var(--warn-text)",
                    }
              }
            >
              {iteration.reportStatus}
            </span>
          )}
        </div>

        <div className="space-y-2">
          {(iteration.reportSummary || iteration.impactSummary) && (
            <div className="at-subtle space-y-1.5 border p-3 text-xs">
              {iteration.reportSummary && (
                <p>
                  <span className="font-semibold">Build Report:</span>{" "}
                  <span className="at-text-support">{iteration.reportSummary}</span>
                </p>
              )}
              {iteration.impactSummary && (
                <p>
                  <span className="font-semibold">Impact Summary:</span>{" "}
                  <span className="at-text-support">{iteration.impactSummary}</span>
                </p>
              )}
            </div>
          )}

          {recordedMeasures.length > 0 && (
            <div className="grid gap-2 sm:grid-cols-2">
              {recordedMeasures.map((m) => (
                <div key={m.id} className="at-subtle border p-2.5 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-semibold leading-snug">{m.metric}</span>
                    <span
                      className="shrink-0 border px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase"
                      style={
                        m.status === "met"
                          ? {
                              backgroundColor: "var(--positive-subtle)",
                              borderColor: "var(--positive-border)",
                              color: "var(--positive-text)",
                            }
                          : {
                              backgroundColor: "var(--warn-subtle)",
                              borderColor: "var(--warn-border)",
                              color: "var(--warn-text)",
                            }
                      }
                    >
                      {m.status}
                    </span>
                  </div>
                  <div className="at-text-support mt-1 flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-[10px]">
                    <span>Target: {m.target}</span>
                    <span>Observed: {m.observed}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

    </div>
  );
}

export function IterationsHistoryView({
  iterations,
  decisions,
  diagrams = [],
  impactReport,
  selectedIterationId,
  selectedArchivePhase,
  selectedPageSlug,
  onNavigate,
  settledCount,
  onCloseIteration,
}: IterationsHistoryViewProps) {
  const ordered = [...iterations].sort((a, b) => b.number - a.number);
  const [openIds, setOpenIds] = useState<ReadonlySet<string>>(
    () => new Set(ordered[0] ? [ordered[0].id] : []),
  );

  const decisionMap = useMemo(
    () => new Map(decisions.map((d) => [d.id, d])),
    [decisions],
  );

  const toggle = (id: string) => {
    setOpenIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // Dedicated archived page view when a specific iteration + pageSlug is selected
  if (selectedIterationId && selectedPageSlug) {
    const iter = ordered.find((i) => i.id === selectedIterationId);
    const allPages = iter
      ? [
          ...iter.problems,
          ...iter.decisionsAndBets,
          ...iter.modelAndDesign,
          ...iter.executedPlan,
        ]
      : [];
    const page = allPages.find((p) => p.slug === selectedPageSlug);

    if (iter && page) {
      const linkedSlugs = extractLinkedSlugs(page.body).filter((s) =>
        allPages.some((p) => p.slug === s && p.slug !== page.slug),
      );
      return (
        <div
          className="mx-auto max-w-4xl space-y-4 pb-8"
          data-atelier-component="archived-page-view"
        >
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <button
              type="button"
              onClick={() => onNavigate?.(iter.id)}
              className="at-btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Iteration #{iter.number}
            </button>
            <span className="at-subtle border px-1.5 py-0.5 font-mono text-[10px] uppercase">
              Archived · {page.phase}
            </span>
            <span className="at-text-muted font-mono text-[11px]">
              {page.slug}
            </span>
          </div>

          <article className="at-surface border p-6">
            <header className="at-border-subtle mb-4 border-b pb-4">
              <h2 className="text-lg font-bold">{page.title}</h2>
              {page.summary && (
                <p className="at-text-support mt-1 text-xs">{page.summary}</p>
              )}
              {linkedSlugs.length > 0 && (
                <div className="mt-3 flex flex-wrap items-center gap-1.5">
                  <span className="at-text-muted inline-flex items-center gap-1 font-mono text-[10px]">
                    <Link2 className="h-3 w-3" /> Connected in Iteration #{iter.number}:
                  </span>
                  {linkedSlugs.map((slug) => {
                    const target = allPages.find((p) => p.slug === slug);
                    if (!target) return null;
                    return (
                      <button
                        key={slug}
                        type="button"
                        onClick={() => onNavigate?.(iter.id, target.slug)}
                        className="at-btn-secondary px-2 py-0.5 font-mono text-[10px]"
                      >
                        {target.title}
                      </button>
                    );
                  })}
                </div>
              )}
            </header>
            <div className="at-markdown">
              <MarkdownViewer
                content={page.body}
                diagrams={diagrams}
                onNavigatePage={(slug) => {
                  if (allPages.some((p) => p.slug === slug)) {
                    onNavigate?.(iter.id, slug);
                  }
                }}
              />
            </div>
          </article>
        </div>
      );
    }
  }

  // Dedicated archived phase cover page when iterationId + archivePhase are selected
  if (selectedIterationId && selectedArchivePhase && !selectedPageSlug) {
    const iter = ordered.find((i) => i.id === selectedIterationId);
    if (iter) {
      const phaseMeta: Record<
        PhaseId,
        { readonly title: string; readonly subtitle: string; readonly pages: readonly ArchivedIterationPage[] }
      > = {
        discover: {
          title: "1. Discover — Problems",
          subtitle: "Archived problem briefs and current-reality snapshots from this iteration.",
          pages: iter.problems,
        },
        discuss: {
          title: "2. Discuss & Decide — Solutions & Decisions",
          subtitle: "Chosen solution directions, bets, and living decisions with rationale.",
          pages: iter.decisionsAndBets,
        },
        model: {
          title: "3. Model & Design — Technical Architecture",
          subtitle: "Domain models, invariants, C4 architecture, boundaries, and ADRs.",
          pages: iter.modelAndDesign,
        },
        plan: {
          title: "4. Plan — Execution & Results",
          subtitle: "Executable plan artifacts, completed steps, build report, and impact measurements.",
          pages: iter.executedPlan,
        },
      };
      const meta = phaseMeta[selectedArchivePhase];
      const resolvedDecisions =
        selectedArchivePhase === "discuss"
          ? iter.decisionIds
              .map((id) => decisionMap.get(id))
              .filter((d): d is Decision => Boolean(d))
          : [];
      const recordedMeasures =
        selectedArchivePhase === "plan"
          ? (impactReport?.measures ?? []).filter((m) => m.source === "recorded")
          : [];

      return (
        <div
          className="mx-auto max-w-4xl space-y-5 pb-8"
          data-atelier-component="archived-phase-cover"
        >
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <button
              type="button"
              onClick={() => onNavigate?.(iter.id)}
              className="at-btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Iteration #{iter.number}
            </button>
            <span className="at-subtle border px-1.5 py-0.5 font-mono text-[10px] uppercase">
              Archived Phase Cover
            </span>
          </div>

          <div className="at-surface border p-5">
            <h2 className="text-base font-bold">{meta.title}</h2>
            <p className="at-text-support mt-1 text-xs">{meta.subtitle}</p>
            <div className="mt-4 grid gap-2.5 sm:grid-cols-2">
              {meta.pages.map((p) => (
                <button
                  key={p.slug}
                  type="button"
                  onClick={() => onNavigate?.(iter.id, p.slug)}
                  className="at-subtle group flex flex-col justify-between border p-3 text-left transition hover:opacity-90"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-xs font-semibold">{p.title}</span>
                      <FileText className="at-text-muted h-3.5 w-3.5 shrink-0 opacity-60 group-hover:opacity-100" />
                    </div>
                    {p.summary && (
                      <p className="at-text-support mt-1 line-clamp-2 text-[11px]">
                        {p.summary}
                      </p>
                    )}
                  </div>
                  <span className="at-text-muted mt-2 font-mono text-[10px]">
                    {p.slug}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {resolvedDecisions.length > 0 && (
            <div className="at-surface space-y-2.5 border p-5">
              <h3 className="at-text-muted flex items-center gap-1.5 font-mono text-[11px] font-bold uppercase tracking-wider">
                <Scale className="h-3.5 w-3.5" />
                Decisions &amp; Rationale ({resolvedDecisions.length})
              </h3>
              <div className="grid gap-2 sm:grid-cols-2">
                {resolvedDecisions.map((dec) => (
                  <div key={dec.id} className="at-subtle border p-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold">
                        <span className="at-text-muted mr-1 font-mono text-[10px]">
                          {dec.id}
                        </span>
                        {dec.title}
                      </span>
                      <span className="border px-1.5 py-0.5 font-mono text-[9px] uppercase">
                        {dec.reversalCost === "hard" ? "One-way" : "Cheap"}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px]">
                      <span className="at-text-muted">Verdict:</span> {dec.verdict}
                    </p>
                    {dec.rationale && (
                      <p className="at-text-support mt-0.5 text-[11px]">
                        <span className="at-text-muted">Why:</span> {dec.rationale}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {selectedArchivePhase === "plan" && iter.executedStepTitles.length > 0 && (
            <div className="at-surface space-y-2.5 border p-5">
              <h3 className="at-text-muted flex items-center gap-1.5 font-mono text-[11px] font-bold uppercase tracking-wider">
                <ListChecks className="h-3.5 w-3.5" />
                Executed Plan Steps ({iter.executedStepTitles.length})
              </h3>
              <ul className="at-subtle space-y-1 border p-3 text-xs">
                {iter.executedStepTitles.map((title) => (
                  <li key={title} className="flex items-start gap-2">
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
                    <span>{title}</span>
                  </li>
                ))}
              </ul>
              {recordedMeasures.length > 0 && (
                <div className="grid gap-2 pt-2 sm:grid-cols-2">
                  {recordedMeasures.map((m) => (
                    <div key={m.id} className="at-subtle border p-2.5 text-xs">
                      <div className="font-semibold">{m.metric}</div>
                      <div className="at-text-support mt-1 font-mono text-[10px]">
                        Target: {m.target} · Observed: {m.observed} ({m.status})
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      );
    }
  }

  const displayedIterations = selectedIterationId
    ? ordered.filter((i) => i.id === selectedIterationId)
    : ordered;

  return (
    <div
      className="mx-auto max-w-5xl space-y-6 pb-8"
      data-atelier-component="iterations-history-view"
    >
      <div className="at-surface flex flex-wrap items-center justify-between gap-3 border p-5">
        <div>
          <div className="flex items-center gap-2">
            <Archive className="h-4 w-4" />
            <h2 className="text-base font-bold">Iterations / History</h2>
            <span className="at-subtle border px-1.5 py-0.5 font-mono text-[10px] font-semibold">
              {iterations.length} archived
            </span>
          </div>
          <p className="at-text-support mt-1 text-xs">
            Visual end-to-end trace of each settled iteration: click any card to
            highlight connected artifacts and drill down into its full Markdown.
          </p>
        </div>
        {settledCount > 0 && onCloseIteration && (
          <button
            type="button"
            onClick={onCloseIteration}
            className="at-btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold"
          >
            <Archive className="h-3.5 w-3.5" />
            Close Iteration ({settledCount} settled)
          </button>
        )}
      </div>

      {ordered.length === 0 ? (
        <div className="at-surface at-text-support border border-dashed p-8 text-center text-xs">
          No archived iterations yet. Once pages are{" "}
          <span className="font-semibold">settled</span> (plan steps done and
          success-criteria measurements recorded in the Impact Report), click{" "}
          <span className="font-semibold">Close Iteration</span> to archive them
          here while leaving open and aligned work untouched.
        </div>
      ) : (
        <div className="space-y-4">
          {displayedIterations.map((iter) => {
            const expanded =
              selectedIterationId === iter.id || openIds.has(iter.id);
            const totalPages =
              iter.problems.length +
              iter.decisionsAndBets.length +
              iter.modelAndDesign.length +
              iter.executedPlan.length;

            return (
              <section key={iter.id} className="at-surface border">
                <button
                  type="button"
                  onClick={() => toggle(iter.id)}
                  className="flex w-full items-center justify-between gap-3 p-4 text-left transition hover:opacity-90"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold">
                        Iteration #{iter.number}
                      </span>
                      <span className="at-text-muted font-mono text-[11px]">
                        {new Date(iter.closedAt).toLocaleString()}
                      </span>
                      {iter.reportStatus && (
                        <span
                          className="border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase"
                          style={
                            iter.reportStatus === "passed"
                              ? {
                                  backgroundColor: "var(--positive-subtle)",
                                  borderColor: "var(--positive-border)",
                                  color: "var(--positive-text)",
                                }
                              : {
                                  backgroundColor: "var(--warn-subtle)",
                                  borderColor: "var(--warn-border)",
                                  color: "var(--warn-text)",
                                }
                          }
                        >
                          {iter.reportStatus}
                        </span>
                      )}
                      <span className="at-subtle border px-1.5 py-0.5 font-mono text-[10px]">
                        {totalPages} page{totalPages === 1 ? "" : "s"}
                      </span>
                    </div>
                    <p className="at-text-support mt-1 text-xs">
                      {iter.summary}
                    </p>
                  </div>
                  {expanded ? (
                    <ChevronDown className="at-text-muted h-4 w-4 shrink-0" />
                  ) : (
                    <ChevronRight className="at-text-muted h-4 w-4 shrink-0" />
                  )}
                </button>

                {expanded && (
                  <div className="at-border-subtle border-t p-5">
                    <IterationPipeline
                      iteration={iter}
                      decisionMap={decisionMap}
                      {...(impactReport ? { impactReport } : {})}
                      onOpenPage={(slug) => onNavigate?.(iter.id, slug)}
                    />
                  </div>
                )}
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
