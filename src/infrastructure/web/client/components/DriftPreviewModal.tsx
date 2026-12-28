import { RefreshCw, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { ArtifactDriftNode } from "../../../../model/index.ts";
import type { ClientSnapshot } from "../api.ts";
import { useWarnBeforeLeaving } from "../drafts.ts";
import { AgentChoice } from "./AgentChoice.tsx";

export interface DriftPreviewModalProps {
  readonly open: boolean;
  readonly snapshot: ClientSnapshot;
  readonly targetLabel: string;
  readonly driftedPages: readonly ArtifactDriftNode[];
  readonly onCancel: () => void;
  readonly onConfirm: (input: {
    readonly selectedIds: readonly string[];
    readonly focusNote: string;
    /** Empty for Auto. */
    readonly agent: string;
  }) => void;
}

export function DriftPreviewModal({
  open,
  snapshot,
  targetLabel,
  driftedPages,
  onCancel,
  onConfirm,
}: DriftPreviewModalProps) {
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [focusNote, setFocusNote] = useState("");
  const [agent, setAgent] = useState("");
  useWarnBeforeLeaving(Boolean(focusNote.trim()));

  useEffect(() => {
    if (!open) return;
    setSelected(new Set(driftedPages.map((n) => n.id)));
    setFocusNote("");
  }, [open, driftedPages]);

  if (!open) return null;

  const toggle = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: Escape listener closes dialog
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Align ${targetLabel}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
      onClick={onCancel}
    >
      {/* biome-ignore lint/a11y/noStaticElementInteractions: stops backdrop dismiss click */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: dialog buttons handle keyboard */}
      <div
        className="at-surface at-border w-full max-w-lg space-y-4 border p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2">
            <RefreshCw
              className="h-4 w-4 shrink-0"
              style={{ color: "var(--accent-bg)" }}
            />
            <div>
              <h3 className="text-sm font-bold">
                Align &ldquo;{targetLabel}&rdquo;
              </h3>
              <p className="at-text-muted text-xs">
                {driftedPages.length > 0
                  ? `${driftedPages.length} drifted page${driftedPages.length === 1 ? "" : "s"} detected. Uncheck any page you want to skip.`
                  : "All pages in this scope are currently fresh. You can still emit a manual alignment check."}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="at-text-muted p-0.5 hover:opacity-75"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {driftedPages.length > 0 && (
          <ul className="max-h-64 space-y-2 overflow-y-auto pr-1">
            {driftedPages.map((node) => {
              const checked = selected.has(node.id);
              const uniqueUpstreams = Array.from(
                new Map(
                  node.driftReasons.map((r) => [r.upstreamId, r]),
                ).values(),
              );
              return (
                <li
                  key={node.id}
                  className="at-subtle border p-2.5 text-xs"
                  style={{
                    borderColor: checked
                      ? "var(--accent-bg)"
                      : "var(--border-subtle)",
                  }}
                >
                  <label className="flex cursor-pointer items-start gap-2">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggle(node.id)}
                      className="mt-0.5 shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold">{node.label}</div>
                      {uniqueUpstreams.length > 0 && (
                        <div className="at-text-muted mt-1 flex flex-wrap gap-1">
                          {uniqueUpstreams.slice(0, 4).map((r) => (
                            <span
                              key={r.upstreamId}
                              className="at-surface border px-1.5 py-0 font-mono text-[10px]"
                            >
                              {r.upstreamLabel}
                            </span>
                          ))}
                          {uniqueUpstreams.length > 4 && (
                            <span className="font-mono text-[10px]">
                              +{uniqueUpstreams.length - 4} more
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  </label>
                </li>
              );
            })}
          </ul>
        )}

        <label className="at-text-support block text-xs font-semibold">
          <span className="mb-1 block">Optional focus note</span>
          <input
            type="text"
            value={focusNote}
            onChange={(e) => setFocusNote(e.target.value)}
            placeholder="e.g. Focus only on the new storage invariants…"
            className="at-input w-full px-2.5 py-1.5 font-normal text-xs"
          />
        </label>

        <AgentChoice
          snapshot={snapshot}
          value={agent}
          onChange={setAgent}
          auto={{ action: "update-downstream" }}
        />

        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="at-btn-secondary px-3 py-1.5 text-xs font-semibold"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={driftedPages.length > 0 && selected.size === 0}
            onClick={() =>
              onConfirm({
                selectedIds: Array.from(selected),
                focusNote: focusNote.trim(),
                agent,
              })
            }
            className="at-btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold disabled:opacity-40"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            {driftedPages.length > 0
              ? `Align Selected (${selected.size})`
              : "Align Now"}
          </button>
        </div>
      </div>
    </div>
  );
}
