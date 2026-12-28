import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";
import type { Comment, Page, TextSelectionMetadata } from "./initiative.ts";
import { findQuote, hasUnambiguousQuote } from "./quote-match.ts";

export type CommentAnchorStatus = "present" | "lost" | "unknown";

interface MdastNode {
  readonly type: string;
  readonly value?: string;
  readonly alt?: string;
  readonly lang?: string | null;
  readonly children?: readonly MdastNode[];
}

const parser = unified().use(remarkParse).use(remarkGfm);

/** Standalone Atelier embedded-record placeholders like `[[hyperagentic:question:q1]]`. */
const EMBED_PLACEHOLDER = /^\s*\[\[[a-z0-9-]+:[a-z0-9-]+:[^\]]+\]\]\s*$/i;

function collectNodeText(node: MdastNode, parts: string[]): void {
  if (node.type === "code") {
    // Diagram source code is rendered as a diagram, not saved text.
    if (node.lang?.toLowerCase() === "mermaid") return;
    if (node.value) parts.push(node.value);
    return;
  }
  if (node.type === "html") return;
  if (node.type === "image") {
    if (node.alt) parts.push(node.alt);
    return;
  }
  if (node.type === "text" || node.type === "inlineCode") {
    if (node.value && !EMBED_PLACEHOLDER.test(node.value)) {
      parts.push(node.value);
    }
    return;
  }
  if (node.children) {
    for (const child of node.children) {
      collectNodeText(child, parts);
    }
  }
}

/**
 * Extracts the visible text of a saved page (title, summary, and Markdown body parsed with
 * `remark-parse` + `remark-gfm`), excluding Mermaid diagram source and embedded record placeholders.
 */
export function extractSavedPageText(
  page: Pick<Page, "title" | "summary" | "body">,
): string {
  const parts: string[] = [];
  if (page.title) parts.push(page.title);
  if (page.summary) parts.push(page.summary);
  if (page.body) {
    const tree = parser.parse(page.body) as unknown as MdastNode;
    collectNodeText(tree, parts);
  }
  return parts.join("\n");
}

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
