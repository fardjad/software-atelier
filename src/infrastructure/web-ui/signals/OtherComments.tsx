import type { Comment } from "../../../model/index.ts";
import { describeActor } from "../access/actor-names.ts";
import { mayDo } from "../access/may-do.ts";
import { useTask } from "../access/use-task.tsx";
import { type ClientSnapshot, sendQueuedComments } from "../api.ts";

/** Whether a queued comment stays when you send your own, because it is not only from you. */
export const isFromOthers = (
  snapshot: Pick<ClientSnapshot, "unsent">,
  comment: Comment,
): boolean => snapshot.unsent?.comments.includes(comment.id) ?? false;

/** Queued comments that go to an agent only if somebody chooses them, one by one. */
export function OtherComments({
  snapshot,
  comments,
  target,
}: {
  readonly snapshot: ClientSnapshot;
  readonly comments: readonly Comment[];
  readonly target: "workspace" | "self-dev";
}) {
  const others = comments.filter((c) => isFromOthers(snapshot, c));
  if (others.length === 0 || !mayDo("send-work")) return null;
  return (
    <details
      data-atelier-component="other-comments"
      className="at-subtle border px-2.5 py-1.5 text-xs"
    >
      <summary className="cursor-pointer font-semibold">
        Not sent with yours ({others.length})
      </summary>
      <p className="at-text-support mt-1">
        Somebody else wrote or changed these, or their key was ended. Read each
        one before you send it. It is then from you.
      </p>
      <ul className="mt-1.5 divide-y divide-[var(--border-subtle)]">
        {others.map((comment) => (
          <OtherComment
            key={comment.id}
            comment={comment}
            keyNames={snapshot.unsent?.keyNames}
            onSend={() =>
              sendQueuedComments(target, [
                { id: comment.id, body: comment.body },
              ])
            }
          />
        ))}
      </ul>
    </details>
  );
}

function OtherComment({
  comment: { actor, editedBy, body },
  keyNames,
  onSend,
}: {
  readonly comment: Comment;
  readonly keyNames: Readonly<Record<string, string>> | undefined;
  readonly onSend: () => Promise<void>;
}) {
  const { busy, problem, run } = useTask();
  return (
    <li className="flex items-start gap-2 py-1.5">
      <div className="min-w-0 flex-1">
        <p className="at-text-muted text-[10px]">
          {actor
            ? describeActor(actor, keyNames)
            : "Written before there was a login"}
          {editedBy && `, changed by ${describeActor(editedBy, keyNames)}`}
        </p>
        <p className="break-words whitespace-pre-wrap">{body}</p>
        {problem}
      </div>
      <button
        type="button"
        disabled={busy}
        onClick={() => run(onSend)}
        className="at-btn-secondary shrink-0 px-2 py-0.5 text-[11px] font-semibold disabled:opacity-40"
      >
        Send
      </button>
    </li>
  );
}
