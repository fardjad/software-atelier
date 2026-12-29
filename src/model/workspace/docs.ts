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

export function slugifyHeading(text: string): string {
  return text
    .toLowerCase()
    .replace(/[`*_~[\]()]/g, "")
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-");
}

export function extractMarkdownHeadings(markdown: string): DocsHeading[] {
  const headings: DocsHeading[] = [];
  const counts = new Map<string, number>();
  let inFence = false;

  for (const line of markdown.split(/\r?\n/)) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const match = line.match(/^(#{1,3})\s+(.+)$/);
    if (!match?.[1] || !match[2]) continue;
    const level = match[1].length;
    const text = match[2].replace(/\s+#+\s*$/, "").trim();
    const base = slugifyHeading(text) || `section-${headings.length + 1}`;
    const seen = counts.get(base) ?? 0;
    counts.set(base, seen + 1);
    const id = seen === 0 ? base : `${base}-${seen}`;
    headings.push({ id, level, text });
  }

  return headings;
}
