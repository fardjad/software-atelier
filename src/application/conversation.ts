/** A comment with its replies. */
import {
  type Comment,
  commentsIn,
  type SignalItem,
  threadAgent,
} from "../model/index.ts";

const MAX_LISTED = 10;
const MAX_LENGTH = 1000;

const cut = (text: string) =>
  text.length > MAX_LENGTH ? `${text.slice(0, MAX_LENGTH - 1)}…` : text;

/** The thread that a request belongs to. A comment without a reply is a thread as well. */
export function threadOfItem(item: SignalItem | undefined): string | undefined {
  if (item?.thread) return item.thread.id;
  const id = item?.metadata?.commentId;
  return typeof id === "string" ? id : undefined;
}

/** What a request has to say about the thread of its comment. */
export function threadFor(
  comments: readonly Comment[],
  comment: Comment,
): Pick<SignalItem, "thread"> {
  if (!comment.replyTo) return {};
  const agent = threadAgent(comments, comment.replyTo);
  return { thread: { id: comment.replyTo, ...(agent ? { agent } : {}) } };
}

/** What the thread was about so far, for an agent that has not seen it. */
export function conversationText(
  comments: readonly Comment[],
  thread: string,
  /** The replies that the agent gets as its tasks. */
  own: readonly string[],
): string | undefined {
  const earlier = commentsIn(comments, thread).filter(
    (c) => !own.includes(c.id),
  );
  if (earlier.length === 0) return undefined;
  const hidden = earlier.length - MAX_LISTED;
  return [
    "This is a reply in a thread. Before it:",
    ...(hidden > 0 ? [`(${hidden} earlier comments are left out)`] : []),
    ...earlier.slice(-MAX_LISTED).map((c) => {
      const result =
        c.status === "resolved"
          ? `Done${c.resolutionNote ? `: ${cut(c.resolutionNote)}` : ""}`
          : c.unfinished
            ? `Not finished: ${cut(c.unfinished.reason ?? c.unfinished.kind)}`
            : "No result yet";
      return `- ${c.author === "human" ? "User" : "Agent"}: ${cut(c.body)}\n  ${result}`;
    }),
  ].join("\n");
}
