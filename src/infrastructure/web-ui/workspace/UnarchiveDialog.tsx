import { ArchiveRestore } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import type { UnarchivePreview } from "../../../application/workspace/index.ts";
import type { Iteration, ReturningGroup } from "../../../model/index.ts";
import { previewUnarchive, type ToUnarchive, unarchivePages } from "../api.ts";
import { Dialog } from "../components/Dialog.tsx";

const messageOf = (err: unknown): string =>
  err instanceof Error ? err.message : String(err);

/** Says what comes back and what does not, and why if nothing can, before it changes anything. */
export function UnarchiveDialog({
  wanted,
  iterations,
  Note,
  mayTakeReasonBack,
  onCancel,
  onDone,
}: {
  readonly wanted: ToUnarchive;
  readonly iterations: readonly Iteration[];
  /** What the Playbook says about it. */
  readonly Note?:
    | ((props: {
        readonly groups: readonly ReturningGroup[];
        readonly iterations: readonly Iteration[];
      }) => ReactNode)
    | undefined;
  readonly mayTakeReasonBack: boolean;
  readonly onCancel: () => void;
  readonly onDone: () => void;
}) {
  const [preview, setPreview] = useState<UnarchivePreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let isOpen = true;
    previewUnarchive(wanted).then(
      (found) => isOpen && setPreview(found),
      (err: unknown) => isOpen && setError(messageOf(err)),
    );
    return () => {
      isOpen = false;
    };
  }, [wanted]);

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      await unarchivePages(wanted);
      onDone();
    } catch (err) {
      setError(messageOf(err));
      setBusy(false);
    }
  };

  const { pages = [], reasons = [], groups = [] } = preview ?? {};
  const isRefused = reasons.length > 0 && !mayTakeReasonBack;
  const titleOf = (slug: string) =>
    pages.find((p) => p.slug === slug)?.title ?? slug;
  return (
    <Dialog title="Unarchive" onClose={onCancel} component="unarchive-dialog">
      <div className="space-y-3 text-xs" aria-live="polite">
        {!preview && !error && (
          <p className="at-text-muted">Looking at what comes back…</p>
        )}
        {preview && (
          <>
            {pages.length > 0 ? (
              <div>
                <p>
                  {pages.length === 1
                    ? "This page moves back into its phase:"
                    : `These ${pages.length} pages move back into their phases:`}
                </p>
                <ul className="mt-1 list-disc space-y-0.5 pl-4 font-semibold">
                  {pages.map(({ slug, title }) => (
                    <li key={slug}>{title}</li>
                  ))}
                </ul>
              </div>
            ) : (
              <p>
                All pages are in their phases already, and stay as they are.
              </p>
            )}
            {Note && <Note groups={groups} iterations={iterations} />}
            {reasons.length > 0 && (
              <div>
                <p>
                  {isRefused
                    ? "This was archived with a reason, so only somebody with the permission to decide can bring it back:"
                    : "This was archived with a reason, which is removed:"}
                </p>
                <ul className="mt-1 list-disc space-y-0.5 pl-4">
                  {reasons.map(({ page, reason }) => (
                    <li key={page}>
                      <span className="font-semibold">{titleOf(page)}:</span>{" "}
                      {reason}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        )}
      </div>
      {error && (
        <p
          role="alert"
          className="whitespace-pre-line text-xs"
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
          disabled={busy || !preview || isRefused}
          onClick={() => void confirm()}
          className="at-btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold disabled:opacity-40"
        >
          <ArchiveRestore aria-hidden className="h-3.5 w-3.5" />
          Unarchive
          {pages.length > 0 &&
            ` ${pages.length} ${pages.length === 1 ? "page" : "pages"}`}
        </button>
      </div>
    </Dialog>
  );
}
