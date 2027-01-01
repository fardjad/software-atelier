import { ArchiveRestore, ArrowLeft } from "lucide-react";
import {
  type ArchiveReason,
  type CollectionRecordsMap,
  type Iteration,
  type IterationPage,
  listIterationPages,
  type Playbook,
} from "../../../model/index.ts";
import { findPage } from "../../shared/navigation.ts";
import type { ClientSnapshot } from "../api.ts";
import { MarkdownViewer } from "../components/MarkdownViewer.tsx";
import { resolvePlaybookViews } from "../extending/block-registry.ts";

/** Whether a link in this iteration opens the page in it. A copy leads to where the page is now. */
export const isOwnPage = (iteration: Iteration, slug: string): boolean =>
  listIterationPages(iteration).some((p) => p.slug === slug && !p.copy);

/** The records of today, with the ones that an iteration saved in their place. */
export function withSaved(
  records: CollectionRecordsMap,
  saved: CollectionRecordsMap,
): CollectionRecordsMap {
  const merged = Object.entries(saved).map(([collection, own]) => {
    const ids = new Set(own.map((r) => r.id));
    const others = (records[collection] ?? []).filter((r) => !ids.has(r.id));
    return [collection, [...own, ...others]] as const;
  });
  return { ...records, ...Object.fromEntries(merged) };
}

/** Why a page, or the group that it is the main page of, was archived unfinished. */
export const reasonIn = (
  { reasons }: Iteration,
  slug: string,
): ArchiveReason | undefined => reasons?.find((r) => r.page === slug);

export function UnarchiveButton({
  label = "Unarchive",
  onClick,
}: {
  readonly label?: string;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="at-btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium"
    >
      <ArchiveRestore aria-hidden className="h-3.5 w-3.5" />
      {label}
    </button>
  );
}

/** A page as an iteration has it. */
export function ArchivedPage({
  iteration,
  page,
  playbook,
  snapshot,
  onUnarchive,
  onOpenIteration,
  onOpenInIteration,
  onOpenPage,
}: {
  readonly iteration: Iteration;
  readonly page: IterationPage;
  readonly playbook: Playbook;
  readonly snapshot: ClientSnapshot | undefined;
  /** Null if it cannot come back from here. */
  readonly onUnarchive: (() => void) | null;
  readonly onOpenIteration: () => void;
  readonly onOpenInIteration: (slug: string) => void;
  /** Opens a page that is not in this iteration. */
  readonly onOpenPage: ((slug: string) => void) | undefined;
}) {
  const views = resolvePlaybookViews(playbook.id);
  const PageExtras = views?.iterationPageExtras;
  const Basis = views?.archiveBasis;
  const saved = views?.iterationRecords?.(iteration);
  const shownSnapshot =
    page.copy && snapshot && saved
      ? { ...snapshot, records: withSaved(snapshot.records, saved) }
      : snapshot;
  const current = snapshot && page.copy ? findPage(page.slug, snapshot) : null;
  const isInNewer =
    current?.view.kind === "iterations" &&
    current.view.iterationId !== iteration.id;
  const reason = reasonIn(iteration, page.slug);
  return (
    <div
      className="mx-auto max-w-4xl space-y-4 pb-8"
      data-atelier-component="archived-page-reader"
    >
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <button
          type="button"
          onClick={onOpenIteration}
          className="at-btn-secondary inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to iteration #{iteration.number}
        </button>
        <span className="at-subtle border px-1.5 py-0.5 font-mono text-[10px] uppercase">
          {page.phase}
        </span>
        {onUnarchive && <UnarchiveButton onClick={onUnarchive} />}
      </div>
      <article className="at-surface border p-6">
        <h2 className="text-lg font-bold tracking-tight">{page.title}</h2>
        {page.copy && (
          <p
            className="at-subtle mt-2 border px-3 py-2 text-xs"
            data-atelier-component="iteration-copy-note"
          >
            This is a copy from when the others were archived. The page stayed
            in its phase, because other work still needed it.{" "}
            {onOpenPage && (current?.view.kind === "page" || isInNewer) && (
              <button
                type="button"
                onClick={() => onOpenPage(page.slug)}
                className="font-semibold underline underline-offset-2"
              >
                {isInNewer
                  ? "Open it in the newest iteration that has it"
                  : "Open the current page"}
              </button>
            )}
          </p>
        )}
        {reason && (
          <div
            className="at-subtle mt-2 space-y-1 border px-3 py-2 text-xs"
            data-atelier-component="archive-reason"
          >
            <ArchivedBecause reason={reason} />
            {reason.basis !== undefined && Basis && (
              <Basis basis={reason.basis} />
            )}
          </div>
        )}
        {page.summary && (
          <p className="at-text-support mt-1 text-sm">{page.summary}</p>
        )}
        <div className="at-border-subtle mt-4 border-t pt-4">
          <MarkdownViewer
            content={page.body}
            {...(shownSnapshot ? { snapshot: shownSnapshot } : {})}
            {...(page.copy ? { readOnly: true } : {})}
            onNavigatePage={(slug) => {
              if (isOwnPage(iteration, slug)) onOpenInIteration(slug);
              else onOpenPage?.(slug);
            }}
          />
        </div>
      </article>
      {PageExtras && (
        <div className="empty:hidden">
          <PageExtras iteration={iteration} page={page} />
        </div>
      )}
    </div>
  );
}

/** Why something was archived although it was not finished. */
export function ArchivedBecause({
  reason: { missing, reason },
}: {
  readonly reason: ArchiveReason;
}) {
  return (
    <>
      <p>
        <span className="font-semibold">Archived unfinished:</span> {reason}
      </p>
      <p className="at-text-muted">
        Missing then: {missing.join(", ") || "not settled"}
      </p>
    </>
  );
}
