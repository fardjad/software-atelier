/** Splits a text so that a change draws only the paragraph, table, or diagram again that changed. */
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { headingNamer } from "../../../model/index.ts";

export interface MarkdownBlock {
  /** Stays the same while the block does, also if others come or go around it. */
  readonly key: string;
  readonly content: string;
  /** For each heading that a link can lead to, from top to bottom. */
  readonly anchors: readonly string[];
}

const parser = unified().use(remarkParse).use(remarkGfm);

const MAX_LINKED_DEPTH = 3;

export function splitIntoBlocks(content: string): readonly MarkdownBlock[] {
  const nameOf = headingNamer();
  const nodes = parser.parse(content).children.map((node) => {
    const start = node.position?.start.offset ?? 0;
    const end = node.position?.end.offset ?? content.length;
    const text = content.slice(start, end);
    const isLinked = node.type === "heading" && node.depth <= MAX_LINKED_DEPTH;
    return {
      type: node.type,
      isDiagram: node.type === "code" && node.lang === "mermaid",
      text,
      anchors: isLinked ? [nameOf(text.replace(/^#+\s+|\s+#+\s*$/g, ""))] : [],
    };
  });
  // Other blocks refer to these, so the text only works as a whole.
  if (
    nodes.some(({ type }) => /^(definition|footnoteDefinition)$/.test(type))
  ) {
    const anchors = nodes.flatMap((n) => n.anchors);
    return [{ key: "all", content, anchors }];
  }
  const seen = new Map<string, number>();
  return nodes.map(({ isDiagram, text, anchors }) => {
    // A diagram keeps its place, so that the old drawing stays until the new one is ready.
    const name = isDiagram ? "diagram" : text;
    const before = seen.get(name) ?? 0;
    seen.set(name, before + 1);
    return { key: `${before} ${name}`, content: text, anchors };
  });
}
