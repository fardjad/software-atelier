import type { Comment } from "./initiative.ts";

/** The first comment of the thread that a comment belongs to. */
export const threadOf = (comment: Pick<Comment, "id" | "replyTo">): string =>
  comment.replyTo ?? comment.id;

/** A comment and its replies, in the order in which they were written. */
export const commentsIn = (
  comments: readonly Comment[],
  thread: string,
): readonly Comment[] =>
  comments
    .filter((c) => threadOf(c) === thread)
    .sort(
      (a, b) =>
        // The first one comes first, whatever the clocks of two computers say.
        Number(b.id === thread) - Number(a.id === thread) ||
        a.createdAt.localeCompare(b.createdAt),
    );

/** The built-in agent that worked on a thread last, or undefined if it was one of the user. */
export const threadAgent = (
  comments: readonly Comment[],
  thread: string,
): string | undefined =>
  commentsIn(comments, thread).findLast((c) => c.handledBy !== undefined)
    ?.handledBy || undefined;
