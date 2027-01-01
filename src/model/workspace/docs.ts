export interface DocsHeading {
  readonly id: string;
  readonly level: number;
  readonly text: string;
}

export interface DocsDocument {
  /** POSIX-style path relative to the docs root (e.g. `user/how-to/extend-atelier.md`). */
  readonly path: string;
  /** POSIX-style parent directory relative to the docs root (empty string for root-level files). */
  readonly folderPath: string;
  readonly segments: readonly string[];
  readonly title: string;
  readonly headings: readonly DocsHeading[];
  readonly tags: readonly string[];
  readonly excludeFromSearch: boolean;
  readonly body: string;
}

export type DocsTreeNode =
  | {
      readonly kind: "dir";
      readonly name: string;
      readonly label: string;
      readonly path: string;
      readonly indexDocPath?: string;
      readonly children: readonly DocsTreeNode[];
    }
  | {
      readonly kind: "file";
      readonly name: string;
      readonly path: string;
      readonly title: string;
    };

export function humanizeDocSegment(segment: string): string {
  const cleaned = segment.replace(/\.md$/i, "").replace(/[-_]+/g, " ").trim();
  if (!cleaned) return segment;
  return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
}

export interface DocsExplorerReport {
  readonly configured: boolean;
  readonly rootDir: string;
  readonly topLevelFolders: readonly string[];
  readonly tree: readonly DocsTreeNode[];
  readonly documents: readonly DocsDocument[];
}

/** The name that GitHub gives a heading in a link, so that a link works in both places. */
export function slugifyHeading(text: string): string {
  return text
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, "")
    .trim()
    .replace(/\s/g, "-");
}

/** Names the headings of one text from top to bottom. A later one with the same words gets a number. */
export function headingNamer(): (text: string) => string {
  const used = new Set<string>();
  return (text) => {
    const name = slugifyHeading(text) || "section";
    let free = name;
    for (let n = 1; used.has(free); n++) free = `${name}-${n}`;
    used.add(free);
    return free;
  };
}

export function extractMarkdownHeadings(markdown: string): DocsHeading[] {
  const headings: DocsHeading[] = [];
  const nameOf = headingNamer();
  let inFence = false;

  for (const line of markdown.split(/\r?\n/)) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const match = line.match(/^(#{1,3})\s+(.+)$/);
    if (!match?.[1] || !match[2]) continue;
    const text = match[2].replace(/\s+#+\s*$/, "").trim();
    headings.push({ id: nameOf(text), level: match[1].length, text });
  }

  return headings;
}
