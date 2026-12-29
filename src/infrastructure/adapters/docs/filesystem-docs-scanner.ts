import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, relative, resolve } from "node:path";
import { parse as parseYaml } from "yaml";
import {
  type DocsDocument,
  type DocsExplorerReport,
  type DocsTreeNode,
  extractMarkdownHeadings,
  humanizeDocSegment,
} from "../../../model/workspace/index.ts";

interface ParsedFrontmatter {
  readonly body: string;
  readonly tags: readonly string[];
  readonly excludeFromSearch: boolean;
  readonly title?: string;
}

function parseFrontmatter(raw: string): ParsedFrontmatter {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!match?.[1]) {
    return { body: raw, tags: [], excludeFromSearch: false };
  }
  const body = raw.slice(match[0].length);
  try {
    const parsed: unknown = parseYaml(match[1]);
    if (!parsed || typeof parsed !== "object") {
      return { body, tags: [], excludeFromSearch: false };
    }
    const obj = parsed as Record<string, unknown>;
    const rawTags = obj.tags;
    const tags = Array.isArray(rawTags)
      ? rawTags.filter(
          (t): t is string => typeof t === "string" && t.length > 0,
        )
      : [];
    const searchObj =
      obj.search && typeof obj.search === "object"
        ? (obj.search as Record<string, unknown>)
        : null;
    const excludeFromSearch = searchObj?.exclude === true;
    const title =
      typeof obj.title === "string" && obj.title.trim().length > 0
        ? obj.title.trim()
        : undefined;
    return {
      body,
      tags,
      excludeFromSearch,
      ...(title ? { title } : {}),
    };
  } catch {
    return { body, tags: [], excludeFromSearch: false };
  }
}

function inferTitle(
  relPath: string,
  body: string,
  frontmatterTitle?: string,
): string {
  if (frontmatterTitle) return frontmatterTitle;
  const h1 = body.match(/^#\s+(.+)$/m);
  if (h1?.[1]) return h1[1].trim();
  const base = relPath.split("/").pop() ?? relPath;
  return humanizeDocSegment(base);
}

function isIndexFileName(name: string): boolean {
  const lower = name.toLowerCase();
  return lower === "readme.md" || lower === "index.md";
}

function scanDirectory(
  rootDir: string,
  currentDir: string,
  docs: DocsDocument[],
): DocsTreeNode[] {
  const entries = readdirSync(currentDir).sort((a, b) => {
    const aIsReadme = a.toLowerCase() === "readme.md";
    const bIsReadme = b.toLowerCase() === "readme.md";
    if (aIsReadme && !bIsReadme) return -1;
    if (!aIsReadme && bIsReadme) return 1;
    return a.localeCompare(b);
  });

  const dirs: DocsTreeNode[] = [];
  const files: DocsTreeNode[] = [];

  for (const entry of entries) {
    if (entry.startsWith(".") || entry === "node_modules") continue;
    const full = join(currentDir, entry);
    const stat = statSync(full);
    const relPosix = relative(rootDir, full).replaceAll("\\", "/");

    if (stat.isDirectory()) {
      const rawChildren = scanDirectory(rootDir, full, docs);
      const indexFile = rawChildren.find(
        (child): child is Extract<DocsTreeNode, { kind: "file" }> =>
          child.kind === "file" && isIndexFileName(child.name),
      );
      const children = indexFile
        ? rawChildren.filter((child) => child !== indexFile)
        : rawChildren;
      if (children.length > 0 || indexFile) {
        dirs.push({
          kind: "dir",
          name: entry,
          label: indexFile?.title ?? humanizeDocSegment(entry),
          path: relPosix,
          ...(indexFile ? { indexDocPath: indexFile.path } : {}),
          children,
        });
      }
    } else if (stat.isFile() && extname(entry).toLowerCase() === ".md") {
      const raw = readFileSync(full, "utf8");
      const fm = parseFrontmatter(raw);
      const title = inferTitle(relPosix, fm.body, fm.title);
      const headings = extractMarkdownHeadings(fm.body);
      const segments = relPosix.split("/");
      const folderPath =
        segments.length > 1 ? segments.slice(0, -1).join("/") : "";

      docs.push({
        path: relPosix,
        folderPath,
        segments,
        title,
        headings,
        tags: fm.tags,
        excludeFromSearch: fm.excludeFromSearch,
        body: fm.body,
      });

      files.push({
        kind: "file",
        name: entry,
        path: relPosix,
        title,
      });
    }
  }

  return [...files, ...dirs];
}

export function resolveDocsDir(
  workspaceDir: string,
  explicitDocsDir?: string,
): string {
  if (explicitDocsDir) return resolve(explicitDocsDir);
  return join(dirname(resolve(workspaceDir)), "docs");
}

export function scanDocsExplorer(
  workspaceDir: string,
  options?: { readonly docsDir?: string },
): DocsExplorerReport {
  const rootDir = resolveDocsDir(workspaceDir, options?.docsDir);
  if (!existsSync(rootDir) || !statSync(rootDir).isDirectory()) {
    return {
      configured: false,
      rootDir,
      topLevelFolders: [],
      tree: [],
      documents: [],
    };
  }

  const documents: DocsDocument[] = [];
  const tree = scanDirectory(rootDir, rootDir, documents);
  const topLevelFolders = tree
    .filter(
      (node): node is Extract<DocsTreeNode, { kind: "dir" }> =>
        node.kind === "dir",
    )
    .map((node) => node.name);

  return {
    configured: documents.length > 0,
    rootDir,
    topLevelFolders,
    tree,
    documents,
  };
}
