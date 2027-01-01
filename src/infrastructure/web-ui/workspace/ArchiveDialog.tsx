import { Archive } from "lucide-react";
import { type FormEvent, type ReactNode, useId, useState } from "react";
import {
  type Archivable,
  type IterationCandidates,
  listArchivables,
  type Playbook,
  previewArchive,
} from "../../../model/index.ts";
import { Dialog } from "../components/Dialog.tsx";

const LEGEND = "at-text-muted mb-1 text-[11px] font-semibold";

export interface ArchiveRequest {
  /** The main pages of groups, and pages that are in none. */
  readonly pages: readonly string[];
  readonly summary: string;
  readonly reasons: Readonly<Record<string, string>>;
}

/** A group or a page to choose. If something is missing, it asks for a reason. */
function Choice({
  item: { page, missing },
  checked,
  mayGiveReason,
  reason,
  onToggle,
  onReason,
  children,
}: {
  readonly item: Archivable;
  readonly checked: boolean;
  readonly mayGiveReason: boolean;
  readonly reason: string;
  readonly onToggle: () => void;
  readonly onReason: (reason: string) => void;
  /** What a screen reader says with the title. */
  readonly children?: ReactNode;
}) {
  const id = useId();
  return (
    <div className="flex items-start gap-2 py-1 text-xs">
      <input
        id={id}
        type="checkbox"
        checked={checked}
        disabled={missing !== undefined && !mayGiveReason}
        onChange={onToggle}
        aria-describedby={missing ? `${id}-missing` : undefined}
        className="mt-0.5 shrink-0"
      />
      <div className="min-w-0 flex-1 space-y-1">
        <label htmlFor={id} className="block cursor-pointer">
          <span className="font-semibold">{page.title}</span>
          {children}
        </label>
        {missing && (
          <p id={`${id}-missing`} style={{ color: "var(--warn-text)" }}>
            Missing: {missing.join(", ") || "not settled"}
            {!mayGiveReason &&
              ". Only somebody with the permission to decide can archive it"}
          </p>
        )}
        {missing && checked && (
          <label className="block">
            <span className="mb-1 block font-semibold">
              Why do you archive it anyway?
            </span>
            <input
              type="text"
              required
              // Spaces are no reason.
              pattern=".*\S.*"
              value={reason}
              onChange={(e) => onReason(e.target.value)}
              onInvalid={(e) =>
                // The browser shows nothing for a field that it cannot show.
                e.currentTarget.closest("details")?.setAttribute("open", "")
              }
              className="at-input w-full px-2.5 py-1.5"
            />
          </label>
        )}
      </div>
    </div>
  );
}

/**
 * Asks what to archive: groups as a whole, and pages without a group. Everything settled is selected
 * at first, or only the page that somebody started with.
 */
export function ArchiveDialog({
  candidates,
  playbook,
  page: start,
  mayGiveReason,
  onCancel,
  onConfirm,
}: {
  readonly candidates: IterationCandidates;
  readonly playbook: Pick<Playbook, "phases">;
  /** The slug of the main page of a group, or of a page that is in none. */
  readonly page?: string | undefined;
  readonly mayGiveReason: boolean;
  readonly onCancel: () => void;
  readonly onConfirm: (request: ArchiveRequest) => Promise<void>;
}) {
  // What somebody chose, so that something that settles while this is open appears as selected.
  const [chosen, setChosen] = useState<Readonly<Record<string, boolean>>>({});
  const [reasons, setReasons] = useState<Readonly<Record<string, string>>>({});
  const [summary, setSummary] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const all = listArchivables(candidates);
  const isSelected = ({ page: { slug }, isSettled, missing }: Archivable) =>
    (chosen[slug] ?? (start === undefined ? isSettled : slug === start)) &&
    (!missing || mayGiveReason);
  const selected = all.filter(isSelected);
  const choice = previewArchive(candidates, selected);
  const copies = new Set(choice.copies.map((p) => p.slug));
  // The iteration counts a copy as a page, too.
  const count = choice.pages.length + choice.copies.length;
  const titleOf = (slug: string) =>
    candidates.pages.find((p) => p.slug === slug)?.title ?? slug;
  /** Why a page of a selected group stays. */
  const staysFor = (slug: string): string => {
    const other = candidates.pageGrouping?.groups.find(
      (g) => g.pages.includes(slug) && !choice.groups.includes(g),
    );
    return other ? `stays for "${titleOf(other.id)}"` : "always stays";
  };

  const confirm = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onConfirm({
        pages: selected.map((a) => a.page.slug),
        summary: summary.trim(),
        reasons: Object.fromEntries(
          selected
            .filter((a) => a.missing)
            .map(({ page: { slug } }) => [slug, reasons[slug]?.trim() ?? ""]),
        ),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  const choiceFor = (item: Archivable) => {
    const { slug, summary: about } = item.page;
    const checked = isSelected(item);
    return (
      <Choice
        key={slug}
        item={item}
        checked={checked}
        mayGiveReason={mayGiveReason}
        reason={reasons[slug] ?? ""}
        onToggle={() => setChosen((old) => ({ ...old, [slug]: !checked }))}
        onReason={(reason) => setReasons((old) => ({ ...old, [slug]: reason }))}
      >
        {item.isGroup
          ? item.pages
              .filter((other) => other !== slug)
              .map((other) => (
                <span key={other} className="at-text-muted block">
                  {titleOf(other)}
                  {checked && copies.has(other) && (
                    <em> ({staysFor(other)}, and the iteration gets a copy)</em>
                  )}
                </span>
              ))
          : about && <span className="at-text-muted block">{about}</span>}
      </Choice>
    );
  };

  const groups = all.filter((a) => a.isGroup);
  const settled = all.filter((a) => !a.isGroup && a.isSettled);
  const others = all.filter((a) => !a.isGroup && !a.isSettled);
  return (
    <Dialog title="Archive" onClose={onCancel} component="archive-dialog">
      <form onSubmit={(e) => void confirm(e)} className="space-y-4">
        <p className="at-text-support text-xs">
          What you select moves into a new iteration, where you can read it and
          bring it back.
          {groups.length > 0 &&
            " Pages that belong together move together. If something that stays needs one of them, it stays too, and the iteration gets a copy."}
        </p>

        <div className="space-y-3">
          {groups.length > 0 && (
            <fieldset>
              <legend className={LEGEND}>
                {candidates.pageGrouping?.label}
              </legend>
              {[
                ...groups.filter((a) => !a.missing),
                ...groups.filter((a) => a.missing),
              ].map(choiceFor)}
            </fieldset>
          )}
          {playbook.phases.map(({ id, label }) => {
            const pages = settled.filter((a) => a.page.phase === id);
            return (
              pages.length > 0 && (
                <fieldset key={id}>
                  <legend className={LEGEND}>{label}</legend>
                  {pages.map(choiceFor)}
                </fieldset>
              )
            );
          })}
          {others.length > 0 && (
            <details open={others.some((a) => a.page.slug === start)}>
              <summary className={`${LEGEND} cursor-pointer`}>
                Other pages ({others.length})
              </summary>
              <p className="at-text-muted text-xs">
                These pages are not settled. If no work belongs to one, it needs
                no reason.
              </p>
              {others.map(choiceFor)}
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
            type="submit"
            disabled={busy || selected.length === 0}
            className="at-btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold disabled:opacity-40"
          >
            <Archive aria-hidden className="h-3.5 w-3.5" />
            Archive {count} {count === 1 ? "page" : "pages"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
