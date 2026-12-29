import { extractSavedPageText, type Page } from "../workspace/index.ts";
import type { Comment, TextSelectionMetadata } from "./comments.ts";
import { findQuote, hasUnambiguousQuote } from "./quote-match.ts";

export type CommentAnchorStatus = "present" | "lost" | "unknown";

/**
 * Checks whether a newly created comment selection is anchored in the saved text of `page`.
 * Only selections captured wholly within saved page content (`inSavedContent: true`) and matching
 * an unambiguous place in the saved text can later be reported as lost.
 */
export function anchorInSavedPage(
  page: Pick<Page, "title" | "summary" | "body">,
  selection: TextSelectionMetadata,
): boolean {
  if (selection.inSavedContent !== true) return false;
  return hasUnambiguousQuote(extractSavedPageText(page), selection);
}

/**
 * Returns whether an open comment's quoted text is `"present"`, `"lost"`, or `"unknown"` in the
 * saved page. Replies inherit the target of their thread's first comment.
 */
export function commentAnchorStatus(
  comment: Comment,
  pagesBySlug: ReadonlyMap<string, Pick<Page, "title" | "summary" | "body">>,
  textCache?: Map<string, string>,
): CommentAnchorStatus {
  if (comment.context?.selfDev) return "unknown";
  if (comment.target.kind !== "text-selection") return "unknown";
  const selection = comment.target.textSelection;
  if (!selection?.pageSlug || selection.savedAnchor !== true) return "unknown";
  const page = pagesBySlug.get(selection.pageSlug);
  if (!page) return "unknown";
  let savedText = textCache?.get(selection.pageSlug);
  if (savedText === undefined) {
    savedText = extractSavedPageText(page);
    textCache?.set(selection.pageSlug, savedText);
  }
  return findQuote(savedText, selection) ? "present" : "lost";
}
