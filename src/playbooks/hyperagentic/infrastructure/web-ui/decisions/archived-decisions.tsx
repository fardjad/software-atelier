import { Link2, Scale } from "lucide-react";
import type { PlaybookViewsSpec } from "../../../../../client.ts";
import {
  type CollectionRecord,
  selectRelevantCollectionRecords,
} from "../../../../../model/index.ts";
import type { ArchivedChain } from "../../../model/chains/index.ts";
import type { Decision } from "../../../model/decisions/index.ts";

type IterationPhaseProps = Parameters<
  NonNullable<PlaybookViewsSpec["iterationPhaseExtras"]>
>[0];

export function archivedDecisions(
  {
    iteration,
    records,
    allPages,
    hoveredKey,
    hoveredPage,
    onHover,
  }: Omit<IterationPhaseProps, "phaseId">,
  chains: readonly Pick<ArchivedChain, "decisions">[],
) {
  const decidedInChains = new Set(
    chains.flatMap((c) => c.decisions.map((d) => d.id)),
  );
  const decIds = (iteration.collections?.decisions ?? []).filter(
    (id) => !decidedInChains.has(id),
  );
  if (decIds.length === 0) return null;
  const recById = new Map((records.decisions ?? []).map((r) => [r.id, r]));
  const resolvedRecords = decIds
    .map((id) => recById.get(id))
    .filter((r): r is CollectionRecord => Boolean(r));
  if (resolvedRecords.length === 0) return null;

  const resolved = resolvedRecords
    .map((rec) => ({ rec, d: rec.data as unknown as Decision }))
    .sort((a, b) => {
      if (a.d.reversalCost !== b.d.reversalCost) {
        return a.d.reversalCost === "one-way" ? -1 : 1;
      }
      return a.d.id.localeCompare(b.d.id);
    });

  // Compute per-decision connected archived pages & sibling decisions
  const idSet = new Set(resolved.map((x) => x.d.id));
  const linkedPagesByDec = new Map<string, readonly string[]>();
  const linkedDecsByDec = new Map<string, Set<string>>();
  const normalizeDecRef = (ref: string): string => {
    if (ref.startsWith("decision:")) return ref.slice(9);
    if (ref.startsWith("decisions:")) return ref.slice(10);
    return ref;
  };

  for (const { rec, d } of resolved) {
    const slugs = allPages
      .filter((p) => selectRelevantCollectionRecords([rec], [p]).length > 0)
      .map((p) => p.slug);
    linkedPagesByDec.set(d.id, slugs);
    for (const dep of d.dependsOn ?? []) {
      const targetId = normalizeDecRef(dep);
      if (!idSet.has(targetId) || targetId === d.id) continue;
      let aSet = linkedDecsByDec.get(d.id);
      if (!aSet) {
        aSet = new Set();
        linkedDecsByDec.set(d.id, aSet);
      }
      let bSet = linkedDecsByDec.get(targetId);
      if (!bSet) {
        bSet = new Set();
        linkedDecsByDec.set(targetId, bSet);
      }
      aSet.add(targetId);
      bSet.add(d.id);
    }
  }

  const hoveredDecId = hoveredKey?.startsWith("decision:")
    ? hoveredKey.slice(9)
    : null;
  const relevantToHoveredPage = hoveredPage
    ? new Set(
        selectRelevantCollectionRecords(resolvedRecords, [hoveredPage]).map(
          (r) => r.id,
        ),
      )
    : new Set<string>();
  const connectedDecs = hoveredDecId
    ? (linkedDecsByDec.get(hoveredDecId) ?? new Set<string>())
    : relevantToHoveredPage;

  return (
    <div className="space-y-2">
      <div className="at-text-muted inline-flex items-center gap-1 font-mono text-[10px] font-semibold uppercase">
        <Scale className="h-3 w-3" />
        Decisions ({resolved.length})
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        {resolved.map(({ d }) => {
          const pageSlugs = linkedPagesByDec.get(d.id) ?? [];
          const decCount = linkedDecsByDec.get(d.id)?.size ?? 0;
          const totalLinks = pageSlugs.length + decCount;
          const isSelected = hoveredDecId === d.id;
          const isConnected = connectedDecs.has(d.id);

          return (
            <article
              key={d.id}
              data-atelier-component="archive-decision-card"
              onMouseEnter={() => onHover(`decision:${d.id}`, pageSlugs)}
              onMouseLeave={() => onHover(null)}
              className="at-subtle flex flex-col justify-between border p-2.5 text-xs transition"
              style={
                isSelected
                  ? {
                      borderColor: "var(--accent-bg)",
                      backgroundColor: "var(--accent-subtle)",
                      boxShadow: "0 0 0 1px var(--accent-bg)",
                    }
                  : isConnected
                    ? {
                        borderColor: "var(--positive-border)",
                        backgroundColor: "var(--positive-subtle)",
                      }
                    : undefined
              }
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="font-semibold">{d.title}</div>
                  {d.reversalCost === "one-way" && (
                    <span
                      className="shrink-0 border px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase"
                      style={{
                        backgroundColor: "var(--warn-subtle)",
                        borderColor: "var(--warn-border)",
                        color: "var(--warn-text)",
                      }}
                    >
                      One-way door
                    </span>
                  )}
                </div>
                <p className="at-text-support mt-0.5 text-[11px]">
                  {d.verdict}
                </p>
              </div>
              {totalLinks > 0 && (
                <div className="at-text-muted mt-1.5 flex items-center justify-end font-mono text-[10px]">
                  <span className="inline-flex items-center gap-0.5">
                    <Link2 className="h-2.5 w-2.5" />
                    {totalLinks}
                  </span>
                </div>
              )}
            </article>
          );
        })}
      </div>
    </div>
  );
}
