/** Finds the code of a test in the text of its file. */

const indent = (line: string): number => line.length - line.trimStart().length;

/**
 * From the first line of the test to the line that closes it, whatever the language. The name comes
 * first, because the line is from the last run and the file can have changed since.
 */
export function codeOfTest(
  text: string,
  { name, line }: { readonly name: string; readonly line?: number | undefined },
): { readonly line: number; readonly code: string } | null {
  const lines = text.split("\n");
  const own = name.slice(name.lastIndexOf(" > ") + 1).replace(/^> /, "");
  const named = lines.flatMap((l, i) => (l.includes(own) ? [i] : []));
  const expected = (line ?? 1) - 1;
  const nearest = named.sort(
    (a, b) => Math.abs(a - expected) - Math.abs(b - expected),
  )[0];
  // The name of a repeated test has values in it, which are not in the code.
  const at = nearest ?? (line === undefined ? undefined : expected);
  if (at === undefined || lines[at] === undefined) return null;
  // A name on a line of its own belongs to the call above it.
  let start = at;
  while (start > 0 && /^\s*["'`]/.test(lines[start] ?? "")) start--;
  const depth = indent(lines[start] ?? "");
  let end = start + 1;
  while (end < lines.length) {
    const next = lines[end] ?? "";
    if (next.trim() && indent(next) <= depth) break;
    end++;
  }
  // `])("name", () => {` closes one thing and opens the next.
  while (/^\s*[)\]}].*[{([]\s*$/.test(lines[end] ?? "")) {
    end++;
    while (end < lines.length) {
      const next = lines[end] ?? "";
      if (next.trim() && indent(next) <= depth) break;
      end++;
    }
  }
  if (/^\s*[)\]}]/.test(lines[end] ?? "")) end++;
  return {
    line: start + 1,
    code: lines
      .slice(start, end)
      .map((l) => l.slice(Math.min(depth, indent(l))))
      .join("\n")
      .trimEnd(),
  };
}

/** Only such files are shown, whatever a record says. */
export const isTestFile = (path: string): boolean =>
  /(^|[/._-])(tests?|specs?|e2e|real)([/._-]|$)|(Tests?|Spec)\.\w+$/.test(path);
