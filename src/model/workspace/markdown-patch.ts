/**
 * Pure, atomic Markdown patching primitives for low-token CLI edits.
 * Zero I/O or framework imports.
 */

import { withUnixLineEnds } from "./line-ends.ts";

export type MarkdownPatchHunk =
  | {
      readonly find: string;
      readonly replace: string;
    }
  | {
      readonly section: string;
      readonly body?: string;
      readonly append?: string;
    };

export interface MarkdownPatchResult {
  readonly body: string;
  readonly hunksApplied: number;
}

function normalizeHeading(raw: string): string {
  return raw
    .trim()
    .replace(/^#+\s*/, "")
    .trim()
    .toLowerCase();
}

interface Heading {
  /** The index of its line. */
  readonly at: number;
  readonly level: number;
  readonly text: string;
}

/** The headings of a text, without lines in code blocks that only look like one. */
function headingsIn(lines: readonly string[]): readonly Heading[] {
  const headings: Heading[] = [];
  let inFence = false;
  for (const [at, line] of lines.entries()) {
    if (/^\s*```/.test(line)) inFence = !inFence;
    const [, marks, text] =
      (!inFence && /^(#{1,6})\s+(.+?)\s*$/.exec(line)) || [];
    if (marks && text) headings.push({ at, level: marks.length, text });
  }
  return headings;
}

function applySectionHunk(
  markdown: string,
  hunk: {
    readonly section: string;
    readonly body?: string;
    readonly append?: string;
  },
): string {
  const lines = markdown.split("\n");
  const wanted = normalizeHeading(hunk.section);
  if (!wanted) {
    throw new Error("Section heading cannot be empty.");
  }
  const headings = headingsIn(lines);
  const index = headings.findIndex((h) => normalizeHeading(h.text) === wanted);
  const heading = headings[index];
  if (!heading) {
    throw new Error(`Section "${hunk.section}" not found in page body.`);
  }
  const next = headings.slice(index + 1).find((h) => h.level <= heading.level);

  // The first line keeps its indent, which can mean code.
  const textOf = (from: number, to?: number) =>
    lines
      .slice(from, to)
      .join("\n")
      .replace(/^(\s*\n)+/, "")
      .trimEnd();
  let content = hunk.body?.trim();
  if (content === undefined) {
    if (hunk.append === undefined) {
      throw new Error(
        `Section hunk for "${hunk.section}" must specify either "body" or "append".`,
      );
    }
    content = `${textOf(heading.at + 1, next?.at)}\n${hunk.append}`
      .replace(/^\n+/, "")
      .trimEnd();
  }
  return [
    textOf(0, heading.at),
    lines[heading.at] ?? "",
    content,
    next ? textOf(next.at) : "",
  ]
    .filter((part) => part !== "")
    .join("\n\n");
}

function applyFindReplaceHunk(
  markdown: string,
  hunk: { readonly find: string; readonly replace: string },
): string {
  if (!hunk.find) {
    throw new Error('Find/replace hunk requires a non-empty "find" string.');
  }
  const firstIdx = markdown.indexOf(hunk.find);
  if (firstIdx === -1) {
    throw new Error(
      `Find snippet not found in page body: ${JSON.stringify(hunk.find.slice(0, 80))}`,
    );
  }
  const secondIdx = markdown.indexOf(hunk.find, firstIdx + hunk.find.length);
  if (secondIdx !== -1) {
    throw new Error(
      `Find snippet is ambiguous (matches multiple locations): ${JSON.stringify(hunk.find.slice(0, 80))}`,
    );
  }
  return (
    markdown.slice(0, firstIdx) +
    hunk.replace +
    markdown.slice(firstIdx + hunk.find.length)
  );
}

/**
 * Applies one or more Markdown patch hunks atomically.
 * Throws if any hunk fails so callers never persist a partial edit.
 */
export function applyMarkdownPatches(
  markdown: string,
  hunks: readonly MarkdownPatchHunk[],
): MarkdownPatchResult {
  if (hunks.length === 0) {
    throw new Error("At least one patch hunk is required.");
  }
  let next = withUnixLineEnds(markdown);
  for (const hunk of hunks) {
    next = withUnixLineEnds(
      "find" in hunk
        ? applyFindReplaceHunk(next, {
            find: withUnixLineEnds(hunk.find),
            replace: hunk.replace,
          })
        : applySectionHunk(next, hunk),
    );
  }
  return { body: next, hunksApplied: hunks.length };
}

/**
 * Extracts Markdown headings (`#` through `###`) for compact warm-signal / outline payloads.
 */
export function extractPageHeadings(markdown: string): readonly string[] {
  return headingsIn(markdown.split(/\r?\n/))
    .filter(({ level }) => level <= 3)
    .map(({ level, text }) => `${"#".repeat(level)} ${text}`);
}
