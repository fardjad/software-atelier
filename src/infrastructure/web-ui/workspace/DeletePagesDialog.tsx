import { Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import type { DeletedPages } from "../../../application/workspace/index.ts";
import {
  type IterationCandidates,
  listArchivables,
} from "../../../model/index.ts";
import { deletePages, previewDeletePages } from "../api.ts";
import { Dialog } from "../components/Dialog.tsx";
import { ErrorText, messageOf } from "../components/ErrorText.tsx";

type Outcome = DeletedPages["effects"][number]["outcome"];

const OUTCOMES: readonly (readonly [Outcome, string])[] = [
  ["deleted", "This is deleted for good:"],
  [
    "removed",
    "This is marked as removed, and does not count any more. Something still points to it:",
  ],
  ["kept", "This stays:"],
  ["restored", "This applies again:"],
];

interface Line {
  readonly kind: string;
  readonly title: string;
  readonly outcome: Outcome;
  readonly because?: string;
}

const linesOf = ({ pages, keptPages, effects }: DeletedPages): Line[] => [
  ...pages.map(
    ({ title }): Line => ({ kind: "Page", title, outcome: "deleted" }),
  ),
  ...keptPages.map(
    ({ title }): Line => ({
      ...{ kind: "Page", title, outcome: "kept" },
      because: "Something else needs it",
    }),
  ),
  ...effects,
];

/** Says what goes with some pages, and why if nothing can, before anything is deleted. */
export function DeletePagesDialog({
  pages,
  phases = [],
  candidates,
  mayTakeDecisionBack,
  onArchive,
  onCancel,
  onDone,
}: {
  /** The slugs of the pages. */
  readonly pages: readonly string[];
  /** The names of phases that are hidden afterwards. */
  readonly phases?: readonly string[];
  readonly candidates: IterationCandidates;
  readonly mayTakeDecisionBack: boolean;
  /** Opens the dialog for archiving, with the main pages of what somebody wanted to delete. */
  readonly onArchive?: ((pages: readonly string[]) => void) | undefined;
  readonly onCancel: () => void;
  /** If it fails, somebody can try again, and nothing is deleted twice. */
  readonly onDone: (deleted: DeletedPages) => Promise<void>;
}) {
  const [withGroups, setWithGroups] = useState(false);
  const [preview, setPreview] = useState<DeletedPages | null>(null);
  const [deleted, setDeleted] = useState<DeletedPages | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a failed attempt asks again.
  useEffect(() => {
    let isOpen = true;
    setPreview(null);
    previewDeletePages({ pages, withGroups }).then(
      (found) => isOpen && setPreview(found),
      (err: unknown) => isOpen && setError(messageOf(err)),
    );
    return () => {
      isOpen = false;
    };
  }, [pages, withGroups, attempt]);

  const confirm = async () => {
    setBusy(true);
    setError(null);
    let result = deleted;
    try {
      result ??= await deletePages({
        ...{ pages, withGroups },
        ...(preview ? { ifRevision: preview.revision } : {}),
      });
      setDeleted(result);
      await onDone(result);
    } catch (err) {
      setError(messageOf(err));
      setBusy(false);
      // Something can have changed, and nobody deletes what they did not see.
      if (!result) setAttempt((n) => n + 1);
    }
  };

  const hasGroup = candidates.pageGrouping?.groups.some(
    (g) =>
      g.pages.some((p) => pages.includes(p)) &&
      g.pages.some((p) => !pages.includes(p)),
  );
  const archivable = listArchivables(candidates).filter((a) =>
    a.pages.some((p) => pages.includes(p)),
  );
  const isRefused = Boolean(preview?.takesDecisionBack) && !mayTakeDecisionBack;
  const lines = preview ? linesOf(preview) : [];
  const count = preview?.pages.length ?? pages.length;
  return (
    <Dialog
      title={count === 1 ? "Delete this page?" : `Delete ${count} pages?`}
      onClose={onCancel}
      busy={busy}
      component="delete-pages-dialog"
    >
      <p className="at-text-support text-xs">
        You cannot undo this. To keep the pages and what was decided on them,
        archive them instead.
      </p>
      {hasGroup && (
        <label className="flex items-start gap-2 text-xs">
          <input
            type="checkbox"
            checked={withGroups}
            disabled={busy}
            onChange={(e) => {
              setError(null);
              setWithGroups(e.target.checked);
            }}
            className="mt-0.5"
          />
          Also delete the other pages that belong together with{" "}
          {pages.length === 1 ? "this one" : "these"}
        </label>
      )}
      <div className="space-y-3 text-xs" aria-live="polite">
        {!preview && !error && (
          <p className="at-text-muted">Looking at what goes with it…</p>
        )}
        {OUTCOMES.map(([outcome, label]) => {
          const found = lines.filter((l) => l.outcome === outcome);
          if (found.length === 0) return null;
          return (
            <div key={outcome}>
              <p>{label}</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-4">
                {found.map(({ kind, title, because }, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: two lines can say the same.
                  <li key={i}>
                    {kind} <span className="font-semibold">{title}</span>
                    {because && (
                      <span className="at-text-muted">. {because}.</span>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
        {phases.length > 0 && (
          <p>
            Afterwards, this is hidden: {phases.join(", ")}. You can show it
            again at any time.
          </p>
        )}
        {isRefused && (
          <p style={{ color: "var(--warn-text)" }}>
            This takes back what somebody decided, so only somebody with the
            permission to decide can delete it.
          </p>
        )}
      </div>
      <ErrorText error={error} />
      <div className="flex flex-wrap items-center justify-end gap-2">
        <button
          type="button"
          disabled={busy}
          onClick={onCancel}
          className="at-btn-secondary px-3 py-1.5 text-xs font-semibold disabled:opacity-40"
        >
          Cancel
        </button>
        {onArchive && archivable.length > 0 && (
          <button
            type="button"
            disabled={busy}
            onClick={() => onArchive(archivable.map((a) => a.page.slug))}
            className="at-btn-secondary px-3 py-1.5 text-xs font-semibold disabled:opacity-40"
          >
            Archive instead
          </button>
        )}
        <button
          type="button"
          disabled={busy || !preview || isRefused}
          onClick={() => void confirm()}
          className="inline-flex items-center gap-1.5 border px-3 py-1.5 text-xs font-semibold transition hover:opacity-90 disabled:opacity-40"
          style={{
            backgroundColor: "var(--danger-subtle)",
            borderColor: "var(--danger-text)",
            color: "var(--danger-text)",
          }}
        >
          <Trash2 aria-hidden className="h-3.5 w-3.5" />
          Delete {count} {count === 1 ? "page" : "pages"}
        </button>
      </div>
    </Dialog>
  );
}
