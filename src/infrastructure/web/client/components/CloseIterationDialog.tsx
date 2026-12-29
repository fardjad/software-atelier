import { Archive, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  choiceOf,
  type IterationCandidates,
  listArchivableGroups,
  listArchivableSingles,
  type Page,
  type PageGroup,
  type Playbook,
} from "../../../../model/index.ts";

function PageChoice({
  page,
  checked,
  onToggle,
}: {
  readonly page: Page;
  readonly checked: boolean;
  readonly onToggle: () => void;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-2 py-1 text-xs">
      <input
        type="checkbox"
        checked={checked}
        onChange={onToggle}
        className="mt-0.5 shrink-0"
      />
      <span>
        <span className="font-semibold">{page.title}</span>
        {page.summary && (
          <span className="at-text-muted block">{page.summary}</span>
        )}
      </span>
    </label>
  );
}

const LEGEND = "at-text-muted mb-1 text-[11px] font-semibold";

/**
 * Asks what goes into the iteration: groups as a whole, settled pages without a group, and pages
 * that can be added. Open it anew each time, so that everything settled is selected.
 */
export function CloseIterationDialog({
  candidates,
  playbook,
  onCancel,
  onConfirm,
}: {
  readonly candidates: IterationCandidates;
  readonly playbook: Playbook;
  readonly onCancel: () => void;
  readonly onConfirm: (input: {
    readonly slugs: readonly string[];
    readonly summary: string;
  }) => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    // The browser keeps the focus inside, and gives it back at the end.
    const shown = dialog.current;
    shown?.showModal();
    return () => shown?.close();
  }, []);
  // What stays, so that something that settles while this is open appears as selected.
  const [staying, setStaying] = useState<ReadonlySet<string>>(new Set());
  const [added, setAdded] = useState<ReadonlySet<string>>(new Set());
  const [summary, setSummary] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const groups = listArchivableGroups(candidates);
  const singles = listArchivableSingles(candidates);
  const isSelected = (id: string) => !staying.has(id);
  const addable = candidates.pages.filter((p) =>
    candidates.addablePages.includes(p.slug),
  );
  const choice = choiceOf(
    candidates,
    new Set(groups.map((g) => g.id).filter(isSelected)),
    new Set([
      ...singles.map((p) => p.slug).filter(isSelected),
      ...addable.map((p) => p.slug).filter((slug) => added.has(slug)),
    ]),
  );
  const pageOf = new Map(candidates.pages.map((p) => [p.slug, p]));
  const copies = new Set(choice.copies.map((p) => p.slug));
  // The iteration counts a copy as a page, too.
  const count = choice.pages.length + choice.copies.length;
  const phases = playbook.phases
    .map(({ id, label }) => ({
      id,
      label,
      pages: singles.filter((p) => p.phase === id),
    }))
    .filter((phase) => phase.pages.length > 0);

  const toggled = (id: string) => (before: ReadonlySet<string>) => {
    const next = new Set(before);
    if (!next.delete(id)) next.add(id);
    return next;
  };
  /** Why a page of a selected group stays. */
  const reasonOf = (slug: string): string => {
    const other = candidates.pageGrouping?.groups.find(
      (g) => g.pages.includes(slug) && !choice.groups.includes(g),
    );
    const title = other && pageOf.get(other.id)?.title;
    return title ? `stays for "${title}"` : "always stays";
  };

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      await onConfirm({
        slugs: choice.pages.map((p) => p.slug),
        summary: summary.trim(),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  const groupChoice = (group: PageGroup) => {
    const [main, ...others] = group.pages.flatMap(
      (slug) => pageOf.get(slug) ?? [],
    );
    if (!main) return null;
    const checked = isSelected(group.id);
    return (
      <label
        key={group.id}
        className="flex cursor-pointer items-start gap-2 py-1 text-xs"
      >
        <input
          type="checkbox"
          checked={checked}
          onChange={() => setStaying(toggled(group.id))}
          className="mt-0.5 shrink-0"
        />
        <span>
          <span className="font-semibold">{main.title}</span>
          {others.map((page) => (
            <span key={page.slug} className="at-text-muted block">
              {page.title}
              {checked && copies.has(page.slug) && (
                <em> ({reasonOf(page.slug)}, and the iteration gets a copy)</em>
              )}
            </span>
          ))}
        </span>
      </label>
    );
  };

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: Escape closes it
    <dialog
      ref={dialog}
      aria-label="Close iteration"
      data-atelier-component="close-iteration-dialog"
      className="at-surface at-border m-auto w-full max-w-lg border p-0 shadow-xl backdrop:bg-black/55"
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
      onClick={(e) => {
        // Only what is around the content is the dialog itself.
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="space-y-4 p-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-sm font-bold">Close iteration</h3>
            <p className="at-text-muted mt-1 text-xs">
              The selected pages move into a new iteration, where you can still
              read them. Clear the ones that describe work that is still open.
              They stay where they are. Decisions and other records stay too.
              {groups.length > 0 &&
                " Pages that belong together move together. If one of them is also needed by something that stays, it stays too, and the iteration gets a copy."}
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
          {groups.length > 0 && (
            <fieldset>
              <legend className={LEGEND}>
                {candidates.pageGrouping?.label}
              </legend>
              {groups.map(groupChoice)}
            </fieldset>
          )}
          {phases.map((phase) => (
            <fieldset key={phase.id}>
              <legend className={LEGEND}>{phase.label}</legend>
              {phase.pages.map((page) => (
                <PageChoice
                  key={page.slug}
                  page={page}
                  checked={isSelected(page.slug)}
                  onToggle={() => setStaying(toggled(page.slug))}
                />
              ))}
            </fieldset>
          ))}
          {addable.length > 0 && (
            <details>
              <summary className={`${LEGEND} cursor-pointer`}>
                Other pages ({addable.length})
              </summary>
              <p className="at-text-muted text-xs">
                No work belongs to these pages, so they do not become settled.
                Select the ones that you no longer need.
              </p>
              {addable.map((page) => (
                <PageChoice
                  key={page.slug}
                  page={page}
                  checked={added.has(page.slug)}
                  onToggle={() => setAdded(toggled(page.slug))}
                />
              ))}
            </details>
          )}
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
            disabled={busy || choice.pages.length === 0}
            onClick={() => void confirm()}
            className="at-btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold disabled:opacity-40"
          >
            <Archive className="h-3.5 w-3.5" />
            Close with {count} {count === 1 ? "page" : "pages"}
          </button>
        </div>
      </div>
    </dialog>
  );
}
