/** How the text of a page is split into the parts that the page shows one by one. */
import { headingNamer, type Page } from "../../../model/index.ts";

export interface ParsedSectionBlock {
  /** The id of the element of the part. For one with a heading, a link can end with it. */
  readonly key: string;
  readonly heading?: string;
  readonly headingLevel?: number;
  /** The line of the text where the part starts. */
  readonly start: number;
  readonly lines: string[];
}

export function parseMarkdownSections(
  page: Pick<Page, "slug" | "body">,
): readonly ParsedSectionBlock[] {
  const lines = page.body.split("\n");
  const blocks: ParsedSectionBlock[] = [];

  let current: {
    key: string;
    heading?: string;
    headingLevel?: number;
    start: number;
    lines: string[];
  } = {
    key: `${page.slug}-intro`,
    start: 0,
    lines: [],
  };
  const nameOf = headingNamer();
  let inCodeFence = false;

  for (const [at, line] of lines.entries()) {
    if (/^\s*```/.test(line)) {
      inCodeFence = !inCodeFence;
      current.lines.push(line);
      continue;
    }
    const h = !inCodeFence ? line.match(/^(#{1,3})\s+(.+)$/) : null;
    if (h?.[1] && h[2]) {
      if (current.heading || current.lines.some((l) => l.trim().length > 0)) {
        blocks.push(current);
      }
      const title = h[2].trim();
      current = {
        key: nameOf(title),
        heading: title,
        headingLevel: h[1].length,
        start: at,
        lines: [],
      };
    } else {
      current.lines.push(line);
    }
  }
  if (current.heading || current.lines.some((l) => l.trim().length > 0)) {
    blocks.push(current);
  }
  return blocks;
}

/** The id of the element that shows a line of the text of a page, for a link to it. */
export function sectionElementId(
  page: Pick<Page, "slug" | "body">,
  line: number,
): string {
  const blocks = parseMarkdownSections(page);
  const block = blocks.findLast((b) => b.start <= line) ?? blocks[0];
  return block?.key ?? `page-${page.slug}`;
}
