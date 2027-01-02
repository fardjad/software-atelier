import {
  BookOpen,
  FileText,
  Layers,
  MessageSquare,
  Search,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AtelierSearchIndex,
  buildSearchRecords,
  type DocsExplorerReport,
  type PhaseId,
  type SearchHit,
  type SearchRecordKind,
  type SearchScopeFilter,
} from "../../../model/index.ts";
import type { PhaseViewTarget } from "../../shared/navigation.ts";
import type { ClientSnapshot } from "../api.ts";

interface GlobalSearchModalProps {
  readonly open: boolean;
  readonly snapshot: ClientSnapshot;
  readonly docsReport: DocsExplorerReport | null;
  readonly activePhase: PhaseId;
  readonly selectedView: PhaseViewTarget;
  readonly initialDocPathPrefix?: string;
  readonly onClose: () => void;
  readonly onSelectHit: (hit: SearchHit) => void;
}

type ScopePreset =
  | { readonly id: "all"; readonly label: string }
  | { readonly id: "docs"; readonly label: string }
  | {
      readonly id: "docs-folder";
      readonly label: string;
      readonly prefix: string;
    }
  | { readonly id: "initiative"; readonly label: string }
  | { readonly id: "phase"; readonly label: string; readonly phase: PhaseId }
  | { readonly id: "tree"; readonly label: string; readonly slug: string }
  | { readonly id: "page"; readonly label: string; readonly slug: string };

const KIND_LABELS: Readonly<Record<string, string>> = {
  docs: "Documentation",
  page: "Pages",
  record: "Records",
  comment: "Comments",
  iteration: "Iterations",
};

function kindIcon(kind: SearchRecordKind) {
  switch (kind) {
    case "docs":
      return <BookOpen className="h-3.5 w-3.5 shrink-0" />;
    case "page":
      return <FileText className="h-3.5 w-3.5 shrink-0" />;
    case "comment":
      return <MessageSquare className="h-3.5 w-3.5 shrink-0" />;
    default:
      return <Layers className="h-3.5 w-3.5 shrink-0" />;
  }
}

function highlightText(text: string, query: string): React.ReactNode {
  const terms = query
    .trim()
    .split(/\s+/)
    .filter((t) => t.length >= 2)
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (terms.length === 0) return text;
  const regex = new RegExp(`(${terms.join("|")})`, "gi");
  const parts = text.split(regex);
  let offset = 0;
  return parts.map((part, idx) => {
    const start = offset;
    offset += part.length;
    return idx % 2 === 1 ? (
      <mark
        key={`m-${start}-${part}`}
        className="px-0.5"
        style={{
          backgroundColor: "var(--accent-subtle)",
          color: "var(--accent-text)",
        }}
      >
        {part}
      </mark>
    ) : (
      part
    );
  });
}

export function GlobalSearchModal({
  open,
  snapshot,
  docsReport,
  activePhase,
  selectedView,
  initialDocPathPrefix,
  onClose,
  onSelectHit,
}: GlobalSearchModalProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [activePresetId, setActivePresetId] = useState<string>("all");
  const [selectedKind, setSelectedKind] = useState<SearchRecordKind | "all">(
    "all",
  );
  const [activeIndex, setActiveIndex] = useState(0);

  const presets = useMemo<readonly ScopePreset[]>(() => {
    const list: ScopePreset[] = [{ id: "all", label: "Everything" }];
    if (docsReport?.configured) {
      list.push({ id: "docs", label: "Documentation" });
      const folderPrefix =
        initialDocPathPrefix ??
        (selectedView.kind === "docs" && selectedView.docPath
          ? selectedView.docPath.split("/").slice(0, -1).join("/")
          : "");
      if (folderPrefix) {
        list.push({
          id: "docs-folder",
          label: `docs/${folderPrefix}/`,
          prefix: folderPrefix,
        });
      }
    }
    list.push({ id: "initiative", label: "This initiative" });
    const activePhaseLabel =
      snapshot.playbook.phases.find((p) => p.id === activePhase)?.shortLabel ??
      activePhase;
    list.push({
      id: "phase",
      label: `${activePhaseLabel} phase`,
      phase: activePhase,
    });
    if (selectedView.kind === "page") {
      list.push({
        id: "tree",
        label: "This page and those under it",
        slug: selectedView.slug,
      });
      list.push({
        id: "page",
        label: "This page",
        slug: selectedView.slug,
      });
    }
    return list;
  }, [
    activePhase,
    docsReport?.configured,
    initialDocPathPrefix,
    selectedView,
    snapshot.playbook.phases,
  ]);

  useEffect(() => {
    if (!open) return;
    if (initialDocPathPrefix) {
      setActivePresetId("docs-folder");
    } else if (selectedView.kind === "docs") {
      setActivePresetId("docs");
    } else {
      setActivePresetId("all");
    }
    setSelectedKind("all");
    setActiveIndex(0);
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [open, initialDocPathPrefix, selectedView.kind]);

  const searchIndex = useMemo(() => {
    if (!open) return null;
    const records = buildSearchRecords({
      docs: docsReport,
      initiative: {
        initiativeId: snapshot.initiative.id,
        pages: snapshot.pages,
        records: snapshot.records,
        edges: snapshot.drift.edges,
        comments: snapshot.comments,
        iterations: snapshot.iterations,
        ...(snapshot.iterationSearchEntries
          ? { iterationSearchEntries: snapshot.iterationSearchEntries }
          : {}),
      },
    });
    return new AtelierSearchIndex(records);
  }, [docsReport, open, snapshot]);

  const filter = useMemo<SearchScopeFilter>(() => {
    const preset = presets.find((p) => p.id === activePresetId) ?? presets[0];
    const base: SearchScopeFilter =
      preset?.id === "docs"
        ? { scope: "docs" }
        : preset?.id === "docs-folder"
          ? { scope: "docs", pathPrefix: preset.prefix }
          : preset?.id === "initiative"
            ? { scope: "workspace" }
            : preset?.id === "phase"
              ? { scope: "workspace", phase: preset.phase }
              : preset?.id === "tree"
                ? { scope: "workspace", subtreeSlug: preset.slug }
                : preset?.id === "page"
                  ? { scope: "workspace", pageSlug: preset.slug }
                  : { scope: "all" };

    return selectedKind === "all"
      ? { ...base, limit: 40 }
      : { ...base, kinds: [selectedKind], limit: 40 };
  }, [activePresetId, presets, selectedKind]);

  const groups = useMemo(() => {
    if (!searchIndex || !query.trim()) return [];
    return searchIndex.searchGrouped(query, filter);
  }, [filter, query, searchIndex]);

  const flatHits = useMemo(() => groups.flatMap((g) => g.hits), [groups]);

  const safeActiveIndex =
    flatHits.length === 0 ? 0 : Math.min(activeIndex, flatHits.length - 1);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Search Atelier"
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 px-4 pt-16"
      onClick={onClose}
      onKeyDown={(ev) => {
        if (ev.key === "Escape") {
          ev.preventDefault();
          onClose();
        }
      }}
    >
      {/* With `tabIndex`, a click on an empty spot keeps the focus in here, and with it the keys. */}
      <div
        role="document"
        tabIndex={-1}
        className="at-surface flex max-h-[75vh] w-full max-w-2xl flex-col border outline-none"
        onClick={(ev) => ev.stopPropagation()}
        onKeyDown={(ev) => {
          if (ev.key === "ArrowDown") {
            ev.preventDefault();
            setActiveIndex((i) =>
              flatHits.length === 0 ? 0 : (i + 1) % flatHits.length,
            );
          } else if (ev.key === "ArrowUp") {
            ev.preventDefault();
            setActiveIndex((i) =>
              flatHits.length === 0
                ? 0
                : (i - 1 + flatHits.length) % flatHits.length,
            );
          } else if (ev.key === "Enter") {
            const chosen = flatHits[safeActiveIndex];
            if (chosen) {
              ev.preventDefault();
              onSelectHit(chosen);
              onClose();
            }
          }
        }}
      >
        <div className="flex items-center gap-2 border-b px-3 py-2.5">
          <Search className="at-text-muted h-4 w-4 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(ev) => setQuery(ev.target.value)}
            placeholder="Search pages, records, comments, iterations, and documentation…"
            className="w-full bg-transparent text-sm outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              className="at-text-muted p-1 hover:opacity-80"
              aria-label="Clear search"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="at-subtle border px-1.5 py-0.5 font-mono text-[10px]"
          >
            Esc
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 border-b px-3 py-2">
          {presets.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => setActivePresetId(preset.id)}
              className="border px-2 py-0.5 text-[11px] font-medium transition"
              style={
                activePresetId === preset.id
                  ? {
                      backgroundColor: "var(--accent-subtle)",
                      borderColor: "var(--accent-bg)",
                      color: "var(--accent-text)",
                    }
                  : {
                      borderColor: "var(--border-subtle)",
                      color: "var(--text-support)",
                    }
              }
            >
              {preset.label}
            </button>
          ))}
          <select
            aria-label="Kind of result"
            value={selectedKind}
            onChange={(ev) =>
              setSelectedKind(ev.target.value as SearchRecordKind | "all")
            }
            className="at-subtle ml-auto border px-2 py-0.5 text-[11px]"
          >
            <option value="all">All kinds</option>
            {Object.entries(KIND_LABELS).map(([kind, label]) => (
              <option key={kind} value={kind}>
                {label}
              </option>
            ))}
          </select>
        </div>

        <div className="flex-1 overflow-y-auto p-2">
          {!query.trim() ? (
            <div className="at-text-muted px-3 py-8 text-center text-xs">
              Type to search. Choose a result with ↑ and ↓, and open it with
              Enter.
            </div>
          ) : groups.length === 0 ? (
            <div className="at-text-muted px-3 py-8 text-center text-xs">
              Nothing found for "{query}" here.
            </div>
          ) : (
            <div className="space-y-2">
              {groups.map((group) => (
                <div key={group.groupKey} className="border">
                  <div className="at-subtle flex items-center justify-between gap-2 border-b px-2.5 py-1 text-[11px] font-semibold">
                    <div className="flex min-w-0 items-center gap-1.5">
                      {kindIcon(group.kind)}
                      <span className="truncate">{group.title}</span>
                    </div>
                    <span className="at-text-muted shrink-0 font-mono text-[10px]">
                      {group.path}
                    </span>
                  </div>
                  <div>
                    {group.hits.map((hit) => {
                      const idx = flatHits.indexOf(hit);
                      const isSelected = idx === safeActiveIndex;
                      return (
                        <button
                          key={hit.id}
                          type="button"
                          onMouseEnter={() => setActiveIndex(idx)}
                          onClick={() => {
                            onSelectHit(hit);
                            onClose();
                          }}
                          className="block w-full border-b px-3 py-2 text-left text-xs last:border-b-0"
                          style={{
                            backgroundColor: isSelected
                              ? "var(--accent-subtle)"
                              : "transparent",
                          }}
                        >
                          {hit.sectionTitle && (
                            <div className="font-semibold">
                              {highlightText(hit.sectionTitle, query)}
                            </div>
                          )}
                          {hit.snippet && (
                            <div className="at-text-muted mt-0.5 line-clamp-2 text-[11px]">
                              {highlightText(hit.snippet, query)}
                            </div>
                          )}
                        </button>
                      );
                    })}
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
