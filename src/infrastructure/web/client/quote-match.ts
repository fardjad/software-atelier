import type { TextSelectionMetadata } from "../../../model/index.ts";

/** Text without white space, and where each of its characters is in the original. */
interface Compact {
  readonly text: string;
  readonly at: readonly number[];
}

/**
 * White space does not count, because a selection has line breaks between blocks, and the text of
 * the elements does not.
 */
function compact(text: string): Compact {
  const at: number[] = [];
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const char = text.charAt(i);
    if (/\s/.test(char)) continue;
    out += char;
    at.push(i);
  }
  return { text: out, at };
}

function commonLength(length: number, same: (i: number) => boolean): number {
  let i = 0;
  while (i < length && same(i)) i++;
  return i;
}

/**
 * Where the quote of a comment is in a text, or null if somebody rewrote it. The exact quote wins.
 * If it is there more than once, the text around it decides. If it is not there, but the text
 * before and after it still is, the comment belongs to what is between them now.
 */
export function findQuote(
  text: string,
  selection: Pick<TextSelectionMetadata, "quote" | "prefix" | "suffix">,
): { readonly start: number; readonly end: number } | null {
  const { text: all, at } = compact(text);
  const quote = compact(selection.quote).text;
  const prefix = compact(selection.prefix ?? "").text;
  const suffix = compact(selection.suffix ?? "").text;
  if (!quote) return null;

  const range = (from: number, to: number) => {
    const start = at[from];
    const last = at[to - 1];
    return start === undefined || last === undefined || to <= from
      ? null
      : { start, end: last + 1 };
  };

  let best: { readonly from: number; readonly score: number } | null = null;
  for (
    let from = all.indexOf(quote);
    from !== -1;
    from = all.indexOf(quote, from + 1)
  ) {
    const end = from + quote.length;
    const score =
      commonLength(
        prefix.length,
        (i) => all[from - 1 - i] === prefix[prefix.length - 1 - i],
      ) + commonLength(suffix.length, (i) => all[end + i] === suffix[i]);
    if (!best || score > best.score) best = { from, score };
  }
  if (best) return range(best.from, best.from + quote.length);

  // A short piece of text is in too many places to say anything.
  if (prefix.length < 8 || suffix.length < 8) return null;
  const before = all.indexOf(prefix);
  if (before === -1 || all.indexOf(prefix, before + 1) !== -1) return null;
  const from = before + prefix.length;
  const to = all.indexOf(suffix, from);
  // Much more text than before means that these two no longer belong together.
  if (to === -1 || to - from > quote.length * 3 + 40) return null;
  return range(from, to);
}
