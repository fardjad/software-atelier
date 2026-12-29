import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";
import type { Page } from "./initiative.ts";

interface MdastNode {
  readonly type: string;
  readonly value?: string;
  readonly alt?: string;
  readonly lang?: string | null;
  readonly children?: readonly MdastNode[];
}

const parser = unified().use(remarkParse).use(remarkGfm);

/** Standalone placeholders like `[[<playbook>:<kind>:<name>]]`. */
const EMBED_PLACEHOLDER = /^\s*\[\[[a-z0-9-]+:[a-z0-9-]+:[^\]]+\]\]\s*$/i;

function collectNodeText(node: MdastNode, parts: string[]): void {
  if (node.type === "code") {
    // Diagram source code is rendered as a diagram, not saved text.
    if (node.lang?.toLowerCase() === "mermaid") return;
    if (node.value) parts.push(node.value);
    return;
  }
  if (node.type === "html") return;
  if (node.type === "image") return;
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
