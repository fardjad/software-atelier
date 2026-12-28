/** The first and last lines of a long text, without holding all of it in memory. */

export interface OutputLimits {
  /** A longer output is shortened. */
  readonly lines: number;
  readonly bytes: number;
  /** How many lines of each end the agent gets. */
  readonly shown: number;
}

export const OUTPUT_LIMITS: OutputLimits = {
  lines: 350,
  bytes: 10 * 1024,
  shown: 50,
};

export const isTooLong = (text: string, limits: OutputLimits): boolean => {
  if (Buffer.byteLength(text) > limits.bytes) return true;
  let lines = text && !text.endsWith("\n") ? 1 : 0;
  for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) {
    lines++;
  }
  return lines > limits.lines;
};

export interface ShownLine {
  readonly n: number;
  readonly text: string;
  /** Set if only this end of the line is shown. */
  readonly only?: "start" | "end";
}

export interface Excerpt {
  readonly head: readonly ShownLine[];
  readonly tail: readonly ShownLine[];
  /** Lines in between that say how another tool gives its full text. */
  readonly hints: readonly ShownLine[];
  readonly lines: number;
  readonly bytes: number;
  /** How much of this text is in none of the three. */
  readonly leftOut: { readonly lines: number; readonly bytes: number };
}

/** Such as `[full output: rtk recall 36365b69]`. */
const HINT = /\[full output: [^\]]*\]/i;
const MAX_HINTS = 20;
const MAX_HINT_BYTES = 500;

/** Not in the middle of a character. */
const firstBytes = (text: string, bytes: number): string =>
  new TextDecoder().decode(Buffer.from(text).subarray(0, bytes), {
    stream: true,
  });
const lastBytes = (text: string, bytes: number): string => {
  const all = Buffer.from(text);
  let start = Math.max(0, all.length - bytes);
  while (start < all.length && ((all[start] ?? 0) & 0xc0) === 0x80) start++;
  return all.subarray(start).toString();
};

interface Line {
  readonly n: number;
  readonly start: string;
  readonly end: string;
  readonly size: number;
}

/** `first` is the number of the first line of the text. */
export async function excerptOf(
  chunks: Iterable<string> | AsyncIterable<string>,
  limits: OutputLimits,
  first = 1,
): Promise<Excerpt> {
  const part = Math.floor(limits.bytes / 4);
  /** How much of one line is kept. */
  const kept = Math.max(part, 4096);
  const head: ShownLine[] = [];
  let headBytes = 0;
  let headOpen = true;
  const tail: Line[] = [];
  let tailBytes = 0;
  const hints: ShownLine[] = [];
  let count = 0;
  let bytes = 0;

  let start = "";
  let end = "";
  let size = 0;
  const add = (piece: string) => {
    size += Buffer.byteLength(piece);
    if (start.length < kept) start += piece.slice(0, kept - start.length);
    end = (end + piece.slice(-kept)).slice(-kept);
  };
  const finishLine = (newline: 0 | 1) => {
    const line: Line = { n: first + count, start, end, size };
    count++;
    bytes += size + newline;

    if (headOpen) {
      if (head.length < limits.shown && headBytes + size + 1 <= part) {
        head.push({ n: line.n, text: start });
        headBytes += size + 1;
      } else {
        if (head.length === 0) {
          head.push({
            n: line.n,
            text: firstBytes(start, part),
            only: "start",
          });
        }
        headOpen = false;
      }
    }

    tail.push(line);
    tailBytes += size + 1;
    while (
      tail.length > 1 &&
      (tail.length > limits.shown || tailBytes > part)
    ) {
      tailBytes -= (tail.shift()?.size ?? 0) + 1;
    }

    const found = HINT.exec(start) ?? HINT.exec(end);
    if (found && hints.length < MAX_HINTS) {
      hints.push({
        n: line.n,
        text: size <= MAX_HINT_BYTES ? start : found[0],
      });
    }
    start = "";
    end = "";
    size = 0;
  };

  for await (const chunk of chunks) {
    let from = 0;
    for (;;) {
      const newline = chunk.indexOf("\n", from);
      if (newline === -1) break;
      add(chunk.slice(from, newline));
      finishLine(1);
      from = newline + 1;
    }
    add(chunk.slice(from));
  }
  if (size > 0) finishLine(0);

  const inHead = new Set(head.filter((l) => !l.only).map((l) => l.n));
  const last = tail
    .filter((l) => !inHead.has(l.n))
    .map(
      (l): ShownLine =>
        l.size > part
          ? { n: l.n, text: lastBytes(l.end, part), only: "end" }
          : { n: l.n, text: l.start },
    );
  const shown = new Set([...head, ...last].map((l) => l.n));
  const between = hints.filter((l) => !shown.has(l.n));
  const all = [...head, ...last, ...between];
  return {
    head,
    tail: last,
    hints: between,
    lines: count,
    bytes,
    leftOut: {
      lines: count - new Set(all.map((l) => l.n)).size,
      bytes: Math.max(
        0,
        all.reduce(
          (left, l) => left - Buffer.byteLength(l.text) - (l.only ? 0 : 1),
          bytes,
        ),
      ),
    },
  };
}
