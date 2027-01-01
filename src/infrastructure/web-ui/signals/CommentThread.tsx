import { Reply } from "lucide-react";
import { type ReactNode, useState } from "react";
import {
  type Comment,
  commentsIn,
  threadAgent,
  threadOf,
} from "../../../model/index.ts";
import { mayDo } from "../access/may-do.ts";
import { AgentChoice } from "../agents/AgentChoice.tsx";
import { type ClientSnapshot, replyToComment } from "../api.ts";
import { useDraft } from "../drafts.ts";

/** The threads of these comments, in the same order. A thread is always complete. */
export const threadsOf = (
  shown: readonly Comment[],
  all: readonly Comment[],
): readonly (readonly Comment[])[] =>
  [...new Set(shown.map(threadOf))].map((id) => commentsIn(all, id));

/** A comment with its replies, and a field for the next one. */
export function CommentThread({
  comments,
  snapshot,
  readOnly = false,
  children,
}: {
  readonly comments: readonly Comment[];
  readonly snapshot: ClientSnapshot;
  readonly readOnly?: boolean;
  readonly children: (comment: Comment) => ReactNode;
}) {
  const [first, ...replies] = comments;
  if (!first) return null;
  return (
    <li className="space-y-1" data-atelier-component="comment-thread">
      <ul className="space-y-1">
        {children(first)}
        {replies.length > 0 && (
          <li>
            <ul className="at-border space-y-1 border-l-2 pl-2">
              {replies.map(children)}
            </ul>
          </li>
        )}
      </ul>
      {!readOnly && <ReplyField comments={comments} snapshot={snapshot} />}
    </li>
  );
}

function ReplyField({
  comments,
  snapshot,
}: {
  readonly comments: readonly Comment[];
  readonly snapshot: ClientSnapshot;
}) {
  const thread = threadOf(comments[0] as Comment);
  const [text, setText] = useDraft<string | null>(`reply:${thread}`, null);
  const [agent, setAgent] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const last = threadAgent(comments, thread);

  const send = async () => {
    if (!text?.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await replyToComment(thread, text.trim(), agent, mayDo("send-work"));
      setText(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  if (text === null) {
    return (
      <button
        type="button"
        onClick={() => setText("")}
        className="at-text-support inline-flex items-center gap-1 px-1 py-0.5 text-[11px] hover:underline"
        data-atelier-component="comment-reply-btn"
      >
        <Reply className="h-3 w-3" />
        Reply
      </button>
    );
  }
  return (
    <div className="space-y-1.5" data-atelier-component="comment-reply">
      <textarea
        // biome-ignore lint/a11y/noAutofocus: the user just asked for this field
        autoFocus
        rows={2}
        value={text}
        aria-label="Reply"
        placeholder="Reply in this thread…"
        onChange={(e) => setText(e.target.value)}
        className="at-input w-full p-1.5 text-xs"
      />
      <div className="flex flex-wrap items-center justify-end gap-1.5">
        <div className="mr-auto">
          <AgentChoice
            compact
            snapshot={snapshot}
            value={agent}
            onChange={setAgent}
            auto={{ action: "comment", ...(last ? { last } : {}) }}
          />
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() => setText(null)}
          className="at-btn-secondary px-2 py-0.5 text-[11px]"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={busy || !text.trim()}
          onClick={() => void send()}
          className="at-btn-primary px-2 py-0.5 text-[11px] font-semibold disabled:opacity-40"
        >
          {mayDo("send-work") ? "Send" : "Reply"}
        </button>
      </div>
      {error && (
        <p className="text-[11px]" style={{ color: "var(--danger-text)" }}>
          {error}
        </p>
      )}
    </div>
  );
}
