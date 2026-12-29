/**
 * Finds web addresses in plain text on the screen of a terminal, also if they take several rows.
 *
 * Pi breaks a word only if it is longer than a row. It then starts at the left edge of its text,
 * fills the row, and continues in the same column below. That is how the parts are found again.
 * If an address ends exactly where a row does, the word below cannot be told apart from it.
 */

export interface AddressPart {
  readonly address: string;
  /** The first column, and the one after the last. */
  readonly from: number;
  readonly to: number;
}

/** Without quotes and punctuation at the end, which belong to the sentence. */
const ADDRESS =
  /https?:\/\/[^\s"'!*(){}|\\^<>`“”‘’«»]*[^\s"':,.!?…{}|\\^~[\]`()<>“”‘’«»]/gi;
const WORD = /[^\s│┃]+/g;
/** Only the edge of the screen or of a table is on the left. */
const AT_LEFT_EDGE = /(^|[│┃])\s*$/;
/** Pi leaves one column free. More would also join rows that only happen to be long. */
const RIGHT_MARGIN = 1;
/** No address is longer than this, so there is no need to look further up. */
const MAX_ROWS = 40;

const wordAt = (row: string, column: number) =>
  /^[^\s│┃]*/.exec(row.slice(column))?.[0] ?? "";

function isFull(row: string, end: number, columns: number): boolean {
  return end >= columns - RIGHT_MARGIN || /^ [│┃]/.test(row.slice(end));
}

/** Cuts text into what is an address and what is not. Every second part is an address. */
export function splitAtAddresses(text: string): readonly string[] {
  const parts: string[] = [];
  let end = 0;
  for (const match of text.matchAll(ADDRESS)) {
    parts.push(text.slice(end, match.index), match[0]);
    end = match.index + match[0].length;
  }
  return [...parts, text.slice(end)];
}

/** The parts of addresses in one row. Each character of a row has to be one column. */
export function findAddresses(
  getRow: (y: number) => string | undefined,
  y: number,
  columns: number,
): readonly AddressPart[] {
  const found: AddressPart[] = [];
  for (let first = y; first > y - MAX_ROWS; first--) {
    const row = getRow(first);
    if (row === undefined) break;
    let reachesDown = false;
    for (const { 0: word, index: left } of row.matchAll(WORD)) {
      const parts = [word];
      if (AT_LEFT_EDGE.test(row.slice(0, left))) {
        let above = row;
        while (isFull(above, left + (parts.at(-1)?.length ?? 0), columns)) {
          const next = getRow(first + parts.length);
          if (next === undefined || !AT_LEFT_EDGE.test(next.slice(0, left))) {
            break;
          }
          const more = wordAt(next, left);
          if (!more || /^https?:\/\//i.test(more)) break;
          parts.push(more);
          above = next;
        }
      }
      const part = parts[y - first];
      if (part === undefined) continue;
      reachesDown = true;
      const before = parts.slice(0, y - first).join("").length;
      for (const { 0: address, index } of parts.join("").matchAll(ADDRESS)) {
        const from = Math.max(index - before, 0);
        const to = Math.min(index + address.length - before, part.length);
        if (from < to) {
          found.push({ address, from: left + from, to: left + to });
        }
      }
    }
    // A word that continues here came from the row above, so an even longer one can exist.
    if (first < y && !reachesDown) break;
  }
  // The longest one is complete. The others start in the middle of it.
  return found
    .filter(
      (a) =>
        !found.some(
          (b) =>
            b !== a &&
            b.address.length > a.address.length &&
            b.from <= a.from &&
            b.to >= a.to,
        ),
    )
    .sort((a, b) => a.from - b.from);
}
