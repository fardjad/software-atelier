import {
  Check,
  CheckCircle2,
  MapPin,
  Pencil,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import { useState } from "react";
import {
  awaitedRecords,
  type Comment,
  isTaskFinal,
} from "../../../model/index.ts";
import { isYours, mayDo } from "../access/may-do.ts";
import { useIsAdmin } from "../access/session.ts";
import { AgentChoice, agentNameOf, handledBy } from "../agents/AgentChoice.tsx";
import {
  type ClientSnapshot,
  deleteComment,
  sendCommentAgain,
  updateComment,
} from "../api.ts";
import { ConfirmDialog } from "../components/ConfirmDialog.tsx";
import { useDraft } from "../drafts.ts";
import { AwaitedRecordLink } from "./AwaitedRecordLink.tsx";
import { SendAgainButton } from "./SendAgainButton.tsx";
import { TaskWaitNotice } from "./TaskWaitNotice.tsx";

interface CommentItemProps {
  readonly comment: Comment;
  readonly showPhase?: boolean;
  readonly active?: boolean;
  /** The page or record is on the screen, but the quoted text is not in it. */
  readonly unanchored?: boolean;
  readonly onHover?: (id: string | null) => void;
  readonly onLocate?: (comment: Comment) => void;
  readonly readOnly?: boolean;
  readonly snapshot?: ClientSnapshot;
  readonly onOpenView?: (viewId: string, anchor: string) => void;
}

export function CommentItem({
  comment,
  showPhase = true,
  active = false,
  unanchored = false,
  onHover,
  onLocate,
  readOnly = false,
  snapshot,
  onOpenView,
}: CommentItemProps) {
  const [draft, setDraft] = useDraft<string | null>(
    `edit-comment:${comment.id}`,
    null,
  );
  const [busy, setBusy] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  const saveEdit = async () => {
    const trimmed = draft?.trim();
    if (!trimmed) return;
    setBusy(true);
    try {
      await updateComment(comment.id, { body: trimmed });
      setDraft(null);
    } finally {
      setBusy(false);
    }
  };

  const setStatus = async (status: Comment["status"]) => {
    setBusy(true);
    try {
      await updateComment(comment.id, { status });
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      await deleteComment(comment.id);
    } finally {
      setBusy(false);
    }
  };

  const { unfinished, actor, editedBy } = comment;
  const isAdmin = useIsAdmin();
  // The web app checks the same.
  const mayEdit = !readOnly && (isAdmin || isYours(actor));
  const mayClose = !readOnly && (mayDo("decide") || isYours(actor));
  const [agent, setAgent] = useState<string | null>(null);
  const by =
    handledBy(snapshot, "comment", comment.id) ??
    (comment.agent && agentNameOf(snapshot, comment.agent));
  const task = snapshot?.signals
    .flatMap((s) => s.tasks)
    .find(
      (t) =>
        t.origin?.kind === "comment" &&
        t.origin.id === comment.id &&
        !isTaskFinal(t),
    );
  const hasTask = task !== undefined;
  const holdup = task && snapshot?.taskHoldups?.[task.id];

  const targetSummary =
    comment.target.kind === "text-selection"
      ? comment.target.textSelection?.pageSlug
        ? `page: ${comment.target.textSelection.pageSlug}${comment.target.textSelection.heading ? ` › ${comment.target.textSelection.heading}` : ""}`
        : (comment.target.selector ?? comment.target.label ?? comment.target.id)
      : (comment.target.label ?? comment.target.selector ?? comment.target.id);
  const excerpt =
    comment.target.textSelection?.quote ??
    comment.context?.targetExcerpt ??
    comment.target.region?.textExcerpt;

  return (
    <li
      id={`comment-card-${comment.id}`}
      onMouseEnter={() => onHover?.(comment.id)}
      onMouseLeave={() => onHover?.(null)}
      style={
        active
          ? {
              borderColor: "var(--accent-bg)",
              backgroundColor: "var(--accent-subtle)",
            }
          : undefined
      }
      className={`border p-2.5 text-xs transition ${active ? "border-2" : "at-subtle"}`}
    >
      <div className="flex items-start justify-between gap-2">
        {/* biome-ignore lint/a11y/noStaticElementInteractions: comment header locates target on click */}
        {/* biome-ignore lint/a11y/useKeyWithClickEvents: keyboard users can use Locate action */}
        <div
          className={`min-w-0 flex-1 ${onLocate ? "cursor-pointer" : ""}`}
          onClick={() => onLocate?.(comment)}
          title={onLocate ? "Show where this comment is" : undefined}
        >
          <div className="at-text-muted flex flex-wrap items-center gap-1.5 text-[10px]">
            {showPhase && !comment.replyTo && (
              <span className="at-surface border px-1 py-0.2 font-semibold uppercase">
                {comment.phase}
              </span>
            )}
            <span className="at-surface border px-1 py-0.2 font-mono">
              {comment.replyTo ? "reply" : comment.target.kind}
            </span>
            <span
              className="border px-1 py-0.2 font-semibold uppercase"
              style={
                comment.status === "resolved"
                  ? {
                      backgroundColor: "var(--positive-subtle)",
                      color: "var(--positive-text)",
                    }
                  : comment.status === "queued"
                    ? {
                        backgroundColor: "var(--warn-subtle)",
                        color: "var(--warn-text)",
                      }
                    : {
                        backgroundColor: "var(--accent-subtle)",
                        color: "var(--accent-text)",
                      }
              }
            >
              {comment.status}
            </span>
            {unanchored && (
              <span
                className="border px-1 py-0.2 font-semibold"
                style={{
                  backgroundColor: "var(--warn-subtle)",
                  color: "var(--warn-text)",
                }}
                title="The quoted text was not found. Somebody changed or removed it, or it is not shown now. The comment keeps the quote."
              >
                Unanchored
              </span>
            )}
            {actor && (
              <span data-atelier-component="comment-author">
                {actor.name}
                {editedBy &&
                  editedBy.actorId !== actor.actorId &&
                  `, changed by ${editedBy.name}`}
              </span>
            )}
            {by && <span data-atelier-component="comment-agent">{by}</span>}
            {comment.context?.uiFrozen && (
              <span className="font-mono text-[10px]">[frozen]</span>
            )}
            {comment.signalId && (
              <span className="font-mono text-[10px]">{comment.signalId}</span>
            )}
          </div>
          {!comment.replyTo && (
            <div className="at-text-support mt-1 truncate font-mono text-[10px] hover:underline">
              {targetSummary}
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {onLocate && (
            <button
              type="button"
              onClick={() => onLocate(comment)}
              title="Show where this comment is"
              className="at-text-muted p-1 hover:opacity-70"
              aria-label="Show where this comment is"
            >
              <MapPin className="h-3 w-3" />
            </button>
          )}
          {draft === null && mayEdit && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setDraft(comment.body);
              }}
              title="Edit comment"
              className="at-text-muted p-1 hover:opacity-70 disabled:opacity-40"
              aria-label="Edit comment"
            >
              <Pencil className="h-3 w-3" />
            </button>
          )}
          {!mayClose ? null : comment.status === "resolved" ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void setStatus("queued")}
              title="Put it back into the queue"
              className="at-text-muted p-1 hover:opacity-70 disabled:opacity-40"
              aria-label="Put it back into the queue"
            >
              <RotateCcw className="h-3 w-3" />
            </button>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => void setStatus("resolved")}
              title="Mark resolved"
              className="at-text-muted p-1 hover:opacity-70 disabled:opacity-40"
              aria-label="Mark resolved"
            >
              <CheckCircle2 className="h-3 w-3" />
            </button>
          )}
          {mayClose && (
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirmDeleteOpen(true)}
              title="Delete comment"
              className="at-text-muted p-1 hover:opacity-70 disabled:opacity-40"
              aria-label="Delete comment"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      {excerpt && !comment.replyTo && (
        // biome-ignore lint/a11y/useKeyWithClickEvents: excerpt click is a mouse shortcut to locate comment
        <p
          onClick={() => onLocate?.(comment)}
          className={`at-surface at-text-muted mt-1.5 line-clamp-2 border-l-2 px-1.5 py-1 text-[10px] italic ${
            onLocate ? "cursor-pointer hover:opacity-80" : ""
          }`}
          style={{ borderLeftColor: "var(--warn-border)" }}
        >
          “{excerpt}”
        </p>
      )}

      {draft !== null ? (
        <div className="mt-2 space-y-1.5">
          <textarea
            rows={2}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            className="at-input w-full p-1.5 text-xs"
          />
          <div className="flex justify-end gap-1.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => setDraft(null)}
              className="at-btn-secondary inline-flex items-center gap-1 px-2 py-0.5 text-[11px]"
            >
              <X className="h-3 w-3" />
              Cancel
            </button>
            <button
              type="button"
              disabled={busy || !draft.trim()}
              onClick={() => void saveEdit()}
              className="at-btn-primary inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold"
            >
              <Check className="h-3 w-3" />
              Save
            </button>
          </div>
        </div>
      ) : (
        <p className="mt-1.5 break-words whitespace-pre-wrap">{comment.body}</p>
      )}

      {snapshot && task && holdup && (
        <div
          data-atelier-component="comment-waits"
          className="at-text-support mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]"
        >
          <TaskWaitNotice snapshot={snapshot} task={task} readOnly={readOnly} />
        </div>
      )}

      {unfinished && (
        <div
          data-atelier-component="comment-unfinished"
          className="mt-1.5 space-y-1 border px-1.5 py-1 text-[11px]"
          style={
            unfinished.kind === "failed"
              ? {
                  backgroundColor: "var(--danger-subtle)",
                  borderColor: "var(--danger-border)",
                  color: "var(--danger-text)",
                }
              : {
                  backgroundColor: "var(--warn-subtle)",
                  borderColor: "var(--warn-border)",
                  color: "var(--warn-text)",
                }
          }
        >
          {(unfinished.reason || unfinished.kind !== "waiting") && (
            <p>
              {unfinished.kind === "failed"
                ? "Failed: "
                : unfinished.kind === "skipped"
                  ? "Skipped: "
                  : ""}
              {unfinished.reason}
            </p>
          )}
          {snapshot &&
            awaitedRecords(unfinished).map((ref) => (
              <p key={ref.id}>
                <AwaitedRecordLink
                  snapshot={snapshot}
                  waitsFor={ref}
                  onOpen={onOpenView}
                />
              </p>
            ))}
          {!readOnly && !hasTask && mayDo("send-work") && (
            <SendAgainButton
              onSend={() => sendCommentAgain(comment.id, agent ?? undefined)}
            >
              {snapshot && (
                <AgentChoice
                  compact
                  snapshot={snapshot}
                  value={agent ?? comment.agent ?? ""}
                  onChange={setAgent}
                  auto={{ action: "comment" }}
                />
              )}
            </SendAgainButton>
          )}
        </div>
      )}

      {comment.resolutionNote && (
        <p
          className="mt-1.5 border px-1.5 py-1 text-[10px]"
          style={{
            backgroundColor: "var(--positive-subtle)",
            color: "var(--positive-text)",
          }}
        >
          Resolved: {comment.resolutionNote}
        </p>
      )}

      <ConfirmDialog
        open={confirmDeleteOpen}
        title="Delete comment?"
        description="This deletes the comment for good."
        confirmLabel="Delete comment"
        onCancel={() => setConfirmDeleteOpen(false)}
        onConfirm={() => {
          setConfirmDeleteOpen(false);
          void remove();
        }}
      />
    </li>
  );
}
