import {
  Archive,
  ArrowDown,
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  FileText,
  Layers,
  Link2,
} from "lucide-react";
import { useMemo, useState } from "react";
import {
  type CollectionRecordsMap,
  type Iteration,
  type IterationPage,
  iterationToLeave,
  listIterationPages,
  type PhaseId,
  type Playbook,
} from "../../../model/index.ts";
import { SavedBy } from "../access/SavedBy.tsx";
import type { ClientSnapshot, ToUnarchive } from "../api.ts";
import { resolvePlaybookViews } from "../extending/block-registry.ts";
import { ArchivedPage, reasonIn, UnarchiveButton } from "./ArchivedPage.tsx";

interface IterationsViewProps {
  readonly iterations: readonly Iteration[];
  readonly records: CollectionRecordsMap;
  readonly playbook: Playbook;
  readonly snapshot?: ClientSnapshot;
  readonly selectedIterationId?: string;
  readonly selectedPhase?: PhaseId;
  readonly selectedPageSlug?: string;
  readonly onNavigate?: (
    iterationId?: string,
    pageSlug?: string,
    iterationPhase?: PhaseId,
  ) => void;
  /** Opens a page that is not in the iteration that is shown. */
  readonly onOpenPage?: (slug: string) => void;
  readonly settledCount?: number;
  readonly onArchive?: () => void;
  /** Missing if this person may not. */
  readonly onUnarchive?: (wanted: ToUnarchive) => void;
}

const PAGE_LINK_RE = /page:([a-zA-Z0-9._-]+)/g;

function extractLinkedSlugs(body: string): readonly string[] {
  const out = new Set<string>();
  for (const match of body.matchAll(PAGE_LINK_RE)) {
    if (match[1]) out.add(match[1]);
  }
  return [...out];
}

function buildIterationConnections(
  allPages: readonly IterationPage[],
): ReadonlyMap<string, ReadonlySet<string>> {
  const slugSet = new Set(allPages.map((p) => p.slug));
  const map = new Map<string, Set<string>>();
  for (const p of allPages) {
    for (const target of extractLinkedSlugs(p.body)) {
      if (!slugSet.has(target) || target === p.slug) continue;
      let fromSet = map.get(p.slug);
      if (!fromSet) {
        fromSet = new Set();
        map.set(p.slug, fromSet);
      }
      let toSet = map.get(target);
      if (!toSet) {
        toSet = new Set();
        map.set(target, toSet);
      }
      fromSet.add(target);
      toSet.add(p.slug);
    }
  }
  return map;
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
  selected = false,
  connected = false,
  linkedCount = 0,
  isUnfinished = false,
  onHover,
  onSelect,
}: {
  readonly page: IterationPage;
  readonly selected?: boolean;
  readonly connected?: boolean;
  readonly linkedCount?: number;
  /** Something was missing when it was archived. */
  readonly isUnfinished?: boolean;
  readonly onHover?: (slug: string | null) => void;
  readonly onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onMouseEnter={() => onHover?.(page.slug)}
      onMouseLeave={() => onHover?.(null)}
      onClick={onSelect}
      className="at-subtle group flex w-full cursor-pointer flex-col justify-between border p-3 text-left transition hover:opacity-95"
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
          <span className="text-xs font-semibold leading-snug">
            {page.title}
          </span>
          <FileText className="at-text-muted mt-0.5 h-3.5 w-3.5 shrink-0 opacity-60 group-hover:opacity-100" />
        </div>
        {page.summary && (
          <p className="at-text-support mt-1 line-clamp-2 text-[11px] leading-relaxed">
            {page.summary}
          </p>
        )}
        {isUnfinished && (
          <p className="mt-1 text-[11px]" style={{ color: "var(--warn-text)" }}>
            Archived unfinished
          </p>
        )}
      </div>
      <div className="at-text-muted mt-2 flex items-center justify-between font-mono text-[10px]">
        <span className="truncate">
          {page.copy && "copy · "}
          {page.slug}
        </span>
        {linkedCount > 0 && (
          <span className="inline-flex shrink-0 items-center gap-0.5">
            <Link2 className="h-2.5 w-2.5" />
            {linkedCount}
          </span>
        )}
      </div>
    </button>
  );
}

export function IterationsView({
  iterations,
  records,
  playbook,
  snapshot,
  selectedIterationId,
  selectedPhase,
  selectedPageSlug,
  onNavigate,
  onOpenPage,
  settledCount = 0,
  onArchive,
  onUnarchive,
}: IterationsViewProps) {
  const [expandedIds, setExpandedIds] = useState<ReadonlySet<string>>(
    () =>
      new Set(
        iterations.length > 0
          ? [iterations[iterations.length - 1]?.id ?? ""]
          : [],
      ),
  );
  const [hovered, setHovered] = useState<{
    readonly iterId: string;
    readonly key: string;
    readonly linkedPageSlugs?: readonly string[];
  } | null>(null);

  const sorted = useMemo(
    () => [...iterations].sort((a, b) => b.number - a.number),
    [iterations],
  );

  const playbookViews = resolvePlaybookViews(playbook.id);
  const IterationExtras = playbookViews?.iterationExtras;

  const wayBack = (iteration: Iteration) => (slug: string) =>
    onUnarchive && iterationToLeave(slug, iterations)?.id === iteration.id
      ? () => onUnarchive({ pages: [slug] })
      : null;

  if (selectedIterationId && selectedPageSlug) {
    const iteration = iterations.find((i) => i.id === selectedIterationId);
    const page =
      iteration &&
      listIterationPages(iteration).find((p) => p.slug === selectedPageSlug);
    if (page) {
      return (
        <ArchivedPage
          iteration={iteration}
          page={page}
          playbook={playbook}
          snapshot={snapshot}
          onUnarchive={wayBack(iteration)(page.slug)}
          onOpenIteration={() => onNavigate?.(iteration.id)}
          onOpenInIteration={(slug) => onNavigate?.(iteration.id, slug)}
          onOpenPage={onOpenPage}
        />
      );
    }
  }

  // Selected archived phase cover view
  if (selectedIterationId && selectedPhase && !selectedPageSlug) {
    const iter = iterations.find((i) => i.id === selectedIterationId);
    if (iter) {
      const phaseSnap = iter.phaseSnapshots?.find(
        (ph) => ph.id === selectedPhase,
      );
      const phaseLabel =
        phaseSnap?.label ??
        playbook.phases.find((p) => p.id === selectedPhase)?.label ??
        selectedPhase;
      const phasePages = iter.pagesByPhase?.[selectedPhase] ?? [];
      const allPages = listIterationPages(iter);
      const connections = buildIterationConnections(allPages);
      const pageBySlug = new Map(allPages.map((p) => [p.slug, p]));
      const activeHover =
        hovered && hovered.iterId === iter.id ? hovered : null;
      const hoveredKey = activeHover?.key ?? null;
      const hoveredPageSlug = hoveredKey?.startsWith("page:")
        ? hoveredKey.slice(5)
        : null;
      const hoveredPage = hoveredPageSlug
        ? (pageBySlug.get(hoveredPageSlug) ?? null)
        : null;
      const connectedSlugs = new Set<string>(
        hoveredPageSlug
          ? (connections.get(hoveredPageSlug) ?? [])
          : (activeHover?.linkedPageSlugs ?? []),
      );
      const handleHover = (
        key: string | null,
        linkedPageSlugs?: readonly string[],
      ) =>
        setHovered(
          key
            ? {
                iterId: iter.id,
                key,
                ...(linkedPageSlugs ? { linkedPageSlugs } : {}),
              }
            : null,
        );
      const PhaseExtras = playbookViews?.iterationPhaseExtras;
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
              Back to iteration #{iter.number}
            </button>
            <span className="at-subtle border px-1.5 py-0.5 font-mono text-[10px] uppercase">
              Phase in an iteration
            </span>
          </div>

          <div className="at-surface border p-5">
            <h2 className="text-base font-bold tracking-tight">{phaseLabel}</h2>
            <p className="at-text-muted mt-1 font-mono text-[11px]">
              Iteration #{iter.number} · {phasePages.length}{" "}
              {phasePages.length === 1 ? "page" : "pages"}
            </p>
          </div>

          {phasePages.length > 0 && (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {phasePages.map((p) => (
                <StageCard
                  key={p.slug}
                  page={p}
                  selected={hoveredPageSlug === p.slug}
                  connected={connectedSlugs.has(p.slug)}
                  linkedCount={connections.get(p.slug)?.size ?? 0}
                  isUnfinished={reasonIn(iter, p.slug) !== undefined}
                  onHover={(slug) => handleHover(slug ? `page:${slug}` : null)}
                  onSelect={() => onNavigate?.(iter.id, p.slug)}
                />
              ))}
            </div>
          )}

          {PhaseExtras && (
            <div className="empty:hidden">
              <PhaseExtras
                iteration={iter}
                phaseId={selectedPhase}
                records={records}
                playbook={playbook}
                allPages={allPages}
                hoveredKey={hoveredKey}
                hoveredPage={hoveredPage}
                onHover={handleHover}
              />
            </div>
          )}
        </div>
      );
    }
  }

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // One is gone if everything in it came back. Then a link to it shows all others.
  const selected = sorted.filter((i) => i.id === selectedIterationId);
  const displayedIterations = selected.length > 0 ? selected : sorted;

  return (
    <div
      className="mx-auto max-w-5xl space-y-5 pb-8"
      data-atelier-component="iterations-view"
    >
      <div className="at-surface flex flex-wrap items-center justify-between gap-4 border p-5">
        <div>
          <div className="flex items-center gap-2">
            <Archive
              className="h-4 w-4"
              style={{ color: "var(--accent-text)" }}
            />
            <h2 className="text-base font-bold tracking-tight">Iterations</h2>
            <span className="at-subtle border px-1.5 py-0.5 font-mono text-[10px] font-semibold">
              {iterations.length}
            </span>
          </div>
          <p className="at-text-support mt-1 text-xs">
            What was archived, with the pages of each phase. You can bring it
            back. A page that other work still needed is there as a copy. Point
            at a page to see which others are linked to it.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {selectedIterationId && (
            <button
              type="button"
              onClick={() => onNavigate?.(undefined)}
              className="at-btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              All iterations
            </button>
          )}
          {onArchive && (
            <button
              type="button"
              onClick={() => onArchive()}
              className="at-btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold"
            >
              <Archive className="h-3.5 w-3.5" />
              Archive
              {settledCount > 0 && ` (${settledCount} settled)`}
            </button>
          )}
        </div>
      </div>

      {sorted.length === 0 ? (
        <div className="at-subtle border p-8 text-center text-xs">
          <p className="at-text-muted">
            No iterations yet. When work is finished, archive it to move its
            pages here.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {displayedIterations.map((iter) => {
            const isOpen =
              selectedIterationId === iter.id || expandedIds.has(iter.id);
            const allPages = listIterationPages(iter);
            const connections = buildIterationConnections(allPages);
            const pageBySlug = new Map(allPages.map((p) => [p.slug, p]));
            const activeHover =
              hovered && hovered.iterId === iter.id ? hovered : null;
            const hoveredKey = activeHover?.key ?? null;
            const hoveredPageSlug = hoveredKey?.startsWith("page:")
              ? hoveredKey.slice(5)
              : null;
            const hoveredPage = hoveredPageSlug
              ? (pageBySlug.get(hoveredPageSlug) ?? null)
              : null;
            const connectedSlugs = new Set<string>(
              hoveredPageSlug
                ? (connections.get(hoveredPageSlug) ?? [])
                : (activeHover?.linkedPageSlugs ?? []),
            );
            const handleHover = (
              key: string | null,
              linkedPageSlugs?: readonly string[],
            ) =>
              setHovered(
                key
                  ? {
                      iterId: iter.id,
                      key,
                      ...(linkedPageSlugs ? { linkedPageSlugs } : {}),
                    }
                  : null,
              );
            const stages: {
              readonly id: PhaseId;
              readonly label: string;
              readonly connectorLabel?: string;
              readonly pages: readonly IterationPage[];
            }[] =
              iter.phaseSnapshots && iter.phaseSnapshots.length > 0
                ? [...iter.phaseSnapshots]
                    .sort((a, b) => a.order - b.order)
                    .map((ph) => ({
                      id: ph.id,
                      label: ph.label,
                      ...(ph.connectorLabel
                        ? { connectorLabel: ph.connectorLabel }
                        : {}),
                      pages: iter.pagesByPhase?.[ph.id] ?? [],
                    }))
                : Object.entries(iter.pagesByPhase ?? {}).map(
                    ([phaseId, pages]) => ({
                      id: phaseId,
                      label:
                        playbook.phases.find((p) => p.id === phaseId)?.label ??
                        phaseId,
                      pages,
                    }),
                  );

            return (
              <section key={iter.id} className="at-surface border">
                <button
                  type="button"
                  onClick={() => toggleExpand(iter.id)}
                  className="flex w-full cursor-pointer items-center justify-between gap-3 px-5 py-4 text-left hover:opacity-90"
                >
                  <div className="flex items-center gap-2.5">
                    {isOpen ? (
                      <ChevronDown className="h-4 w-4 shrink-0" />
                    ) : (
                      <ChevronRight className="h-4 w-4 shrink-0" />
                    )}
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold">
                          Iteration #{iter.number}
                        </span>
                        <span className="at-text-muted font-mono text-[11px]">
                          {new Date(iter.closedAt).toLocaleDateString()} ·{" "}
                          {allPages.length} page
                          {allPages.length === 1 ? "" : "s"}
                        </span>
                        <SavedBy names={{ Archived: iter.closedBy }} />
                      </div>
                      <p className="at-text-support mt-0.5 text-xs">
                        {iter.summary}
                      </p>
                    </div>
                  </div>
                </button>

                {isOpen && (
                  <div className="at-border-subtle space-y-4 border-t p-5">
                    {allPages.length === 0 && (
                      <p className="at-text-support text-xs">
                        All of its pages came back. It stays because they link
                        to it.
                      </p>
                    )}
                    {onUnarchive && allPages.length > 0 && (
                      <UnarchiveButton
                        label="Unarchive everything"
                        onClick={() => onUnarchive({ iteration: iter.id })}
                      />
                    )}
                    {IterationExtras && (
                      <div className="empty:hidden">
                        <IterationExtras
                          iteration={iter}
                          records={records}
                          onOpenPage={(slug) => onNavigate?.(iter.id, slug)}
                          unarchive={wayBack(iter)}
                        />
                      </div>
                    )}
                    {stages.map((stage, idx) => {
                      const PhaseExtras = playbookViews?.iterationPhaseExtras;
                      if (stage.pages.length === 0 && !PhaseExtras) {
                        return null;
                      }
                      if (stage.pages.length === 0 && PhaseExtras) {
                        return (
                          <div key={stage.id} className="empty:hidden">
                            <PhaseExtras
                              iteration={iter}
                              phaseId={stage.id}
                              records={records}
                              playbook={playbook}
                              allPages={allPages}
                              hoveredKey={hoveredKey}
                              hoveredPage={hoveredPage}
                              onHover={handleHover}
                            />
                          </div>
                        );
                      }
                      return (
                        <div key={stage.id} className="space-y-3">
                          {idx > 0 && (
                            <StageConnector
                              label={stage.connectorLabel ?? "flows into"}
                            />
                          )}
                          <div className="at-border-subtle border-l-2 pl-4">
                            <div className="mb-2 flex items-center gap-2">
                              <Layers className="at-text-muted h-3.5 w-3.5" />
                              <h3 className="font-mono text-[11px] font-bold uppercase tracking-wider">
                                {stage.label}
                              </h3>
                              <span className="at-text-muted font-mono text-[10px]">
                                {stage.pages.length} page
                                {stage.pages.length === 1 ? "" : "s"}
                              </span>
                            </div>
                            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                              {stage.pages.map((p) => (
                                <StageCard
                                  key={p.slug}
                                  page={p}
                                  selected={hoveredPageSlug === p.slug}
                                  connected={connectedSlugs.has(p.slug)}
                                  linkedCount={
                                    connections.get(p.slug)?.size ?? 0
                                  }
                                  isUnfinished={
                                    reasonIn(iter, p.slug) !== undefined
                                  }
                                  onHover={(slug) =>
                                    handleHover(slug ? `page:${slug}` : null)
                                  }
                                  onSelect={() => onNavigate?.(iter.id, p.slug)}
                                />
                              ))}
                            </div>
                            {PhaseExtras && (
                              <div className="mt-3 empty:hidden">
                                <PhaseExtras
                                  iteration={iter}
                                  phaseId={stage.id}
                                  records={records}
                                  playbook={playbook}
                                  allPages={allPages}
                                  hoveredKey={hoveredKey}
                                  hoveredPage={hoveredPage}
                                  onHover={handleHover}
                                />
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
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
