import { Archive, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { Page, Playbook } from "../../../../model/index.ts";

/** Asks which settled pages go into the iteration. Open it anew each time, so that all are selected. */
export function CloseIterationDialog({
  pages,
  playbook,
  onCancel,
  onConfirm,
}: {
  readonly pages: readonly Page[];
  readonly playbook: Playbook;
  readonly onCancel: () => void;
  readonly onConfirm: (input: {
    readonly slugs: readonly string[];
    readonly summary: string;
  }) => Promise<void>;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);
  // What stays, so that a page that settles while this is open appears as selected.
  const [staying, setStaying] = useState<ReadonlySet<string>>(new Set());
  const [summary, setSummary] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const slugs = pages.map((p) => p.slug).filter((slug) => !staying.has(slug));
  const phases = playbook.phases
    .map(({ id, label }) => ({
      id,
      label,
      pages: pages.filter((p) => p.phase === id),
    }))
    .filter((phase) => phase.pages.length > 0);

  const toggle = (slug: string) =>
    setStaying((before) => {
      const next = new Set(before);
      if (!next.delete(slug)) next.add(slug);
      return next;
    });

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      await onConfirm({ slugs, summary: summary.trim() });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: Escape closes it
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Close iteration"
      data-atelier-component="close-iteration-dialog"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
      onClick={onCancel}
    >
      {/* biome-ignore lint/a11y/noStaticElementInteractions: stops the click that closes it */}
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: the buttons handle the keyboard */}
      <div
        className="at-surface at-border w-full max-w-lg space-y-4 border p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold">Close iteration</h3>
            <p className="at-text-muted mt-1 text-xs">
              The selected pages move into a new iteration, where you can still
              read them. Clear the ones that describe work that is still open.
              They stay where they are. Decisions and other records stay too.
            </p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="at-text-muted p-0.5 hover:opacity-75"
            aria-label="Cancel"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-72 space-y-3 overflow-y-auto pr-1">
          {phases.map((phase) => (
            <fieldset key={phase.id}>
              <legend className="at-text-muted mb-1 text-[11px] font-semibold">
                {phase.label}
              </legend>
              {phase.pages.map((page) => (
                <label
                  key={page.slug}
                  className="flex cursor-pointer items-start gap-2 py-1 text-xs"
                >
                  <input
                    type="checkbox"
                    checked={!staying.has(page.slug)}
                    onChange={() => toggle(page.slug)}
                    className="mt-0.5 shrink-0"
                  />
                  <span>
                    <span className="font-semibold">{page.title}</span>
                    {page.summary && (
                      <span className="at-text-muted block">
                        {page.summary}
                      </span>
                    )}
                  </span>
                </label>
              ))}
            </fieldset>
          ))}
        </div>

        <label className="at-text-support block text-xs font-semibold">
          <span className="mb-1 block">
            What this iteration was about (optional)
          </span>
          <input
            type="text"
            value={summary}
            onChange={(e) => setSummary(e.target.value)}
            className="at-input w-full px-2.5 py-1.5 text-xs font-normal"
          />
        </label>

        {error && (
          <p
            role="alert"
            className="text-xs"
            style={{ color: "var(--danger-text)" }}
          >
            {error}
          </p>
        )}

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
            disabled={busy || slugs.length === 0}
            onClick={() => void confirm()}
            className="at-btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold disabled:opacity-40"
          >
            <Archive className="h-3.5 w-3.5" />
            Close with {slugs.length} {slugs.length === 1 ? "page" : "pages"}
          </button>
        </div>
      </div>
    </div>
  );
}
