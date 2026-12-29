import { BookOpen, ChevronRight, Search } from "lucide-react";
import { useEffect, useMemo } from "react";
import {
  type DocsDocument,
  type DocsExplorerReport,
  humanizeDocSegment,
} from "../../../model/index.ts";
import { MarkdownViewer } from "../components/MarkdownViewer.tsx";

interface DocsViewProps {
  readonly report: DocsExplorerReport;
  readonly activeDocPath?: string;
  readonly activeHeadingId?: string;
  readonly onOpenDocs: (docPath: string, headingId?: string) => void;
  readonly onOpenSearch: (docPathPrefix?: string) => void;
}

function resolveRelativeDocPath(
  fromDocPath: string,
  href: string,
): {
  readonly docPath: string;
  readonly headingId?: string;
} | null {
  if (/^(https?:|mailto:|#)/i.test(href)) return null;
  const [rawPath = "", rawHash = ""] = href.split("#");
  if (!rawPath.toLowerCase().endsWith(".md")) return null;

  const baseSegments = fromDocPath.split("/").slice(0, -1);
  for (const part of rawPath.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (baseSegments.length === 0) return null;
      baseSegments.pop();
    } else {
      baseSegments.push(part);
    }
  }
  const docPath = baseSegments.join("/");
  return {
    docPath,
    ...(rawHash ? { headingId: decodeURIComponent(rawHash) } : {}),
  };
}

export function DocsView({
  report,
  activeDocPath,
  activeHeadingId,
  onOpenDocs,
  onOpenSearch,
}: DocsViewProps) {
  const activeDoc: DocsDocument | undefined = useMemo(() => {
    if (activeDocPath) {
      const exact = report.documents.find((d) => d.path === activeDocPath);
      if (exact) return exact;
    }
    return (
      report.documents.find((d) => d.path.toLowerCase() === "readme.md") ??
      report.documents[0]
    );
  }, [activeDocPath, report.documents]);

  useEffect(() => {
    if (!activeHeadingId) return;
    requestAnimationFrame(() => {
      const el = document.getElementById(activeHeadingId);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    });
  }, [activeHeadingId]);

  if (!report.configured || report.documents.length === 0) {
    return (
      <div className="at-surface border p-8 text-center">
        <BookOpen className="at-text-muted mx-auto mb-2 h-6 w-6" />
        <h2 className="text-sm font-semibold">No documentation found</h2>
        <p className="at-text-muted mt-1 text-xs">
          Atelier shows the Markdown files in the folder <code>docs/</code> of
          your project here.
        </p>
      </div>
    );
  }

  if (!activeDoc) return null;

  return (
    <article
      className="at-surface min-w-0 border p-6"
      data-atelier-component="docs-view"
    >
      <div className="at-text-muted mb-4 flex flex-wrap items-center justify-between gap-2 border-b pb-3 text-xs">
        <div className="flex flex-wrap items-center gap-1">
          <span>Documentation</span>
          {activeDoc.segments.slice(0, -1).map((seg) => (
            <span key={seg} className="inline-flex items-center gap-1">
              <ChevronRight className="h-3 w-3" />
              <span>{humanizeDocSegment(seg)}</span>
            </span>
          ))}
          <span className="inline-flex items-center gap-1 font-semibold">
            <ChevronRight className="h-3 w-3" />
            <span>{activeDoc.title}</span>
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {activeDoc.tags.map((tag) => (
            <span
              key={tag}
              className="at-subtle border px-1.5 py-0.5 text-[10px] font-medium"
            >
              #{tag}
            </span>
          ))}
          <button
            type="button"
            onClick={() => onOpenSearch(activeDoc.folderPath || undefined)}
            className="at-btn-secondary inline-flex items-center gap-1.5 px-2 py-0.5 text-[11px] font-semibold"
          >
            <Search className="h-3 w-3" />
            Search{" "}
            {activeDoc.folderPath
              ? `${activeDoc.folderPath}/`
              : "documentation"}
          </button>
        </div>
      </div>

      {activeDoc.headings.filter((h) => h.level >= 2).length > 1 && (
        <div className="at-subtle mb-5 border p-3">
          <div className="at-text-muted mb-1.5 text-[10px] font-bold tracking-wider uppercase">
            On this page
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
            {activeDoc.headings
              .filter((h) => h.level >= 2)
              .map((h) => (
                <button
                  key={h.id}
                  type="button"
                  onClick={() => onOpenDocs(activeDoc.path, h.id)}
                  className="at-text-support hover:underline"
                  style={{
                    paddingLeft: h.level === 3 ? "8px" : undefined,
                  }}
                >
                  {h.text}
                </button>
              ))}
          </div>
        </div>
      )}

      <div
        onClickCapture={(ev) => {
          const target = (ev.target as HTMLElement | null)?.closest("a");
          if (!target) return;
          const href = target.getAttribute("href");
          if (!href) return;
          const resolved = resolveRelativeDocPath(activeDoc.path, href);
          if (!resolved) return;
          const exists = report.documents.some(
            (d) => d.path === resolved.docPath,
          );
          if (!exists) return;
          ev.preventDefault();
          onOpenDocs(resolved.docPath, resolved.headingId);
        }}
      >
        <MarkdownViewer content={activeDoc.body} />
      </div>
    </article>
  );
}
