import { BookOpen } from "lucide-react";
import { useState } from "react";
import {
  type BlockRenderProps,
  MarkdownViewer,
  type SidebarViewRenderProps,
  type SidebarViewSpec,
} from "../../../../../client.ts";
import { recordAnchor, recordArtifactId } from "../../../../../model/index.ts";
import type { GlossaryTerm } from "../../../model/chains/index.ts";
import { CollectionLinkStrip } from "../shared/collection-link-strip.tsx";

function GlossaryView({ records, onNavigatePage }: SidebarViewRenderProps) {
  const [search, setSearch] = useState("");
  const [areaFilter, setAreaFilter] = useState("all");
  const all = records.map((r) => r.data as unknown as GlossaryTerm);
  const areas = Array.from(new Set(all.map((t) => t.area))).sort();
  const q = search.trim().toLowerCase();
  const filtered = all.filter((t) => {
    if (areaFilter !== "all" && t.area !== areaFilter) return false;
    if (q) {
      const hay =
        `${t.term} ${t.area} ${t.definition} ${(t.aliases ?? []).join(" ")}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return (
    <div className="at-surface mx-auto max-w-4xl border p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <BookOpen className="at-text-muted h-4 w-4" />
          <h2 className="text-sm font-semibold">
            Glossary ({filtered.length}/{all.length})
          </h2>
        </div>
      </div>
      {all.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search terms…"
            className="at-input min-w-44 flex-1 px-2.5 py-1.5 text-xs"
          />
          <select
            aria-label="Area"
            value={areaFilter}
            onChange={(e) => setAreaFilter(e.target.value)}
            className="at-input px-2 py-1.5 text-xs"
          >
            <option value="all">All areas ({all.length})</option>
            {areas.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
        </div>
      )}
      {filtered.length === 0 ? (
        <p className="at-text-muted text-xs">
          {all.length === 0 ? "No terms yet." : "No matching terms."}
        </p>
      ) : (
        <div className="space-y-2">
          {filtered.map((t) => (
            <div
              key={t.id}
              id={recordAnchor(t.id)}
              data-atelier-target={`glossary-term:${t.id}`}
              data-atelier-artifact={recordArtifactId("glossary", t.id)}
              className="at-subtle border p-3 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-semibold">{t.term}</span>
                <span className="at-surface at-text-support border px-2 py-0.5 font-mono text-[10px]">
                  {t.area}
                </span>
              </div>
              <div className="at-text-support mt-1 leading-relaxed">
                <MarkdownViewer
                  content={t.definition}
                  inline
                  onNavigatePage={onNavigatePage}
                />
              </div>
              {t.aliases && t.aliases.length > 0 && (
                <div className="mt-1.5 flex flex-wrap items-center gap-1 text-[11px]">
                  <span className="at-text-muted">Also called:</span>
                  {t.aliases.map((alias) => (
                    <span
                      key={alias}
                      className="at-surface at-text-support border px-1.5 py-0.5 font-mono text-[10px]"
                    >
                      {alias}
                    </span>
                  ))}
                </div>
              )}
              {t.invariants && t.invariants.length > 0 && (
                <ul className="at-text-support mt-1.5 list-disc space-y-0.5 pl-4 text-[11px] leading-relaxed">
                  {t.invariants.map((inv) => (
                    <li key={`${t.id}-inv-${inv}`}>
                      <MarkdownViewer
                        content={inv}
                        inline
                        onNavigatePage={onNavigatePage}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export const glossaryView: SidebarViewSpec = {
  id: "glossary",
  label: "Glossary",
  phase: "model",
  collection: "glossary",
  order: 40,
  render: GlossaryView,
};

export const GlossaryBlock = (props: BlockRenderProps) => (
  <CollectionLinkStrip
    label="Glossary"
    collection="glossary"
    viewId="glossary"
    snapshot={props.snapshot}
    onNavigateView={props.onNavigateView}
  />
);
