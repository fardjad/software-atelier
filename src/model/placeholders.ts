/**
 * A line of a page that stands for something that a Playbook or an extension shows, such as
 * `[[hyperagentic:diagram:login]]`.
 */
export interface Placeholder {
  /** The id of the Playbook or the extension that shows it. */
  readonly playbook: string;
  /** `block` is a block of a page template. Playbooks and extensions define other kinds. */
  readonly kind: string;
  readonly id: string;
}

const PARTS =
  "\\[\\[([a-z0-9][a-z0-9-]*):([a-zA-Z0-9_-]+):([a-zA-Z0-9._-]+)\\]\\]";
const WHOLE_LINE = new RegExp(`^\\s*${PARTS}\\s*$`);

const fromMatch = (match: RegExpMatchArray): Placeholder => ({
  playbook: match[1] ?? "",
  kind: match[2] ?? "",
  id: match[3] ?? "",
});

/** Null if the line is something else. A placeholder has a line of its own. */
export function parsePlaceholder(line: string): Placeholder | null {
  const match = line.match(WHOLE_LINE);
  return match && fromMatch(match);
}

/** All placeholders that a text names, also in the middle of a line. */
export const placeholdersIn = (text: string): readonly Placeholder[] =>
  [...text.matchAll(new RegExp(PARTS, "g"))].map(fromMatch);

export const placeholderText = ({ playbook, kind, id }: Placeholder): string =>
  `[[${playbook}:${kind}:${id}]]`;
