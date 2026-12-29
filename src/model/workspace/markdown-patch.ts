/**
 * Pure, atomic Markdown patching primitives for low-token CLI edits.
 * Zero I/O or framework imports.
 */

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

function applySectionHunk(
  markdown: string,
  hunk: {
    readonly section: string;
    readonly body?: string;
    readonly append?: string;
  },
): string {
  const lines = markdown.split(/\r?\n/);
  const targetNorm = normalizeHeading(hunk.section);
  if (!targetNorm) {
    throw new Error("Section heading cannot be empty.");
  }

  let startIdx = -1;
  let headingLevel = 0;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i]?.match(/^(#{1,6})\s+(.+?)\s*$/);
    if (!m) continue;
    if (normalizeHeading(m[2] ?? "") === targetNorm) {
      startIdx = i;
      headingLevel = (m[1] ?? "").length;
      break;
    }
  }

  if (startIdx === -1) {
    throw new Error(`Section "${hunk.section}" not found in page body.`);
  }

  let endIdx = lines.length;
  for (let i = startIdx + 1; i < lines.length; i++) {
    const m = lines[i]?.match(/^(#{1,6})\s+/);
    if (m && (m[1] ?? "").length <= headingLevel) {
      endIdx = i;
      break;
    }
  }

  const headingLine = lines[startIdx] ?? "";
  const before = lines.slice(0, startIdx);
  const after = lines.slice(endIdx);

  if (hunk.body !== undefined) {
    const replacementLines =
      hunk.body.trim().length > 0
        ? ["", ...hunk.body.trim().split(/\r?\n/), ""]
        : [""];
    return [...before, headingLine, ...replacementLines, ...after]
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  if (hunk.append !== undefined) {
    const existingContent = lines
      .slice(startIdx + 1, endIdx)
      .join("\n")
      .trimEnd();
    const appended = existingContent
      ? `${existingContent}\n${hunk.append}`
      : `\n${hunk.append}`;
    return [
      ...before,
      headingLine,
      ...appended.split(/\r?\n/),
      ...(after.length > 0 ? ["", ...after] : []),
    ]
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  throw new Error(
    `Section hunk for "${hunk.section}" must specify either "body" or "append".`,
  );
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
  let next = markdown;
  for (const hunk of hunks) {
    if ("find" in hunk) {
      next = applyFindReplaceHunk(next, hunk);
    } else {
      next = applySectionHunk(next, hunk);
    }
  }
  return { body: next, hunksApplied: hunks.length };
}

/**
 * Extracts Markdown headings (`#` through `###`) for compact warm-signal / outline payloads.
 */
export function extractPageHeadings(markdown: string): readonly string[] {
  const headings: string[] = [];
  for (const line of markdown.split(/\r?\n/)) {
    const m = line.match(/^(#{1,3})\s+(.+?)\s*$/);
    if (m?.[2]) {
      headings.push(`${m[1]} ${m[2].trim()}`);
    }
  }
  return headings;
}
