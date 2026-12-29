import { Maximize2, Minimize2, ZoomIn, ZoomOut } from "lucide-react";
import mermaid from "mermaid";
import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import remarkGfm from "remark-gfm";
import {
  type Comment,
  type CommentTarget,
  type Placeholder,
  parsePlaceholder,
  placeholderText,
} from "../../../model/index.ts";
import type { ClientSnapshot } from "../api.ts";
import {
  addressOfPageLink,
  hrefOf,
  inAtelier,
  openAddress,
} from "../browser-address.ts";
import { resolvePlaceholder } from "../extending/block-registry.ts";
import { AtelierLink } from "./AtelierLink.tsx";

function isDarkModeActive(): boolean {
  const explicit = document.documentElement.dataset.theme;
  if (explicit === "dark") return true;
  if (explicit === "light") return false;
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;
}

/**
 * Shows a rendered diagram at its natural size times `--diagram-zoom`, and shrinks it if the
 * container is narrower. Mermaid keeps its theme colors in the same `style` attribute, so
 * override single properties and never replace the attribute.
 */
export function sizeDiagram(svg: SVGElement): void {
  const naturalWidth = Number(svg.getAttribute("viewBox")?.split(/[\s,]+/)[2]);
  if (naturalWidth > 0) {
    svg.style.maxWidth = `calc(${naturalWidth}px * var(--diagram-zoom, 1))`;
  }
  svg.style.width = "100%";
  svg.style.height = "auto";
  svg.style.display = "block";
  svg.style.margin = "0 auto";
}

function InlineMermaidBlock({
  source,
  onNavigatePage,
}: {
  readonly source: string;
  readonly onNavigatePage?: (slug: string) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [expanded, setExpanded] = useState(false);
  const reactId = useId().replace(/:/g, "");

  useEffect(() => {
    let cancelled = false;
    setError(null);
    const dark = isDarkModeActive();
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: "loose",
      theme: dark ? "dark" : "neutral",
      fontSize: 15,
      flowchart: {
        useMaxWidth: true,
        padding: 16,
        nodeSpacing: 40,
        rankSpacing: 48,
      },
      sequence: {
        useMaxWidth: true,
        actorFontSize: 14,
        messageFontSize: 14,
        noteFontSize: 13,
      },
    });
    void mermaid
      .render(`md-m-${reactId}-${Date.now()}`, source.trim())
      .then(({ svg, bindFunctions }) => {
        if (!cancelled && containerRef.current) {
          containerRef.current.innerHTML = svg;
          bindFunctions?.(containerRef.current);
          const svgEl = containerRef.current.querySelector("svg");
          if (svgEl) {
            sizeDiagram(svgEl);
          }
          for (const link of containerRef.current.querySelectorAll("a")) {
            const href =
              link.getAttribute("href") ?? link.getAttribute("xlink:href");
            const address = inAtelier(href ?? undefined);
            if (address) {
              link.setAttribute("href", hrefOf(address));
              link.removeAttribute("xlink:href");
              link.removeAttribute("target");
              link.addEventListener("click", (ev) => {
                ev.preventDefault();
                openAddress(address);
              });
            } else if (onNavigatePage) {
              const pageMatch = href?.match(
                /^(?:page:|#page:)([a-zA-Z0-9._-]+)$/,
              );
              if (pageMatch?.[1]) {
                const targetSlug = pageMatch[1];
                link.removeAttribute("target");
                link.style.cursor = "pointer";
                link.addEventListener("click", (ev) => {
                  ev.preventDefault();
                  onNavigatePage(targetSlug);
                });
              }
            }
          }
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [source, reactId, onNavigatePage]);

  if (error) {
    return (
      <div className="at-subtle my-4 border p-3 text-xs">
        <div
          className="mb-1 font-mono text-[10px]"
          style={{ color: "var(--danger-text)" }}
        >
          Mermaid render error: {error}
        </div>
        <pre className="whitespace-pre-wrap wrap-anywhere font-mono text-xs">
          {source}
        </pre>
      </div>
    );
  }

  return (
    <div
      data-atelier-component="inline-mermaid"
      className={`at-subtle border ${
        expanded ? "fixed inset-6 z-50 flex flex-col p-5" : "my-4"
      }`}
    >
      <div className="at-border-subtle flex items-center justify-between border-b px-3 py-1.5 text-[11px]">
        <span className="at-text-muted font-mono text-[10px] uppercase">
          Diagram
        </span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() =>
              setZoom((z) => Math.max(0.25, Number((z - 0.15).toFixed(2))))
            }
            className="at-btn-secondary p-1"
            title="Zoom out"
          >
            <ZoomOut className="h-3 w-3" />
          </button>
          <span className="at-text-muted w-10 text-center font-mono text-[10px]">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() =>
              setZoom((z) => Math.min(2.2, Number((z + 0.15).toFixed(2))))
            }
            className="at-btn-secondary p-1"
            title="Zoom in"
          >
            <ZoomIn className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={() => setExpanded((e) => !e)}
            className="at-btn-secondary p-1"
            title={expanded ? "Close fullscreen" : "Expand fullscreen"}
          >
            {expanded ? (
              <Minimize2 className="h-3 w-3" />
            ) : (
              <Maximize2 className="h-3 w-3" />
            )}
          </button>
        </div>
      </div>
      <div className={`overflow-auto p-4 ${expanded ? "min-h-0 flex-1" : ""}`}>
        <div
          ref={containerRef}
          style={
            {
              "--diagram-zoom": zoom,
              width: `${Math.round(zoom * 100)}%`,
            } as CSSProperties
          }
        />
      </div>
    </div>
  );
}

function TextLink({
  href,
  children,
}: {
  readonly href?: string | undefined;
  readonly children?: ReactNode;
}) {
  const address = inAtelier(href) ?? addressOfPageLink(href);
  return (
    <span
      className="underline hover:opacity-80"
      style={{ color: "var(--accent-text)" }}
    >
      {address ? (
        <AtelierLink address={address}>{children}</AtelierLink>
      ) : (
        <a href={href} target="_blank" rel="noreferrer">
          {children}
        </a>
      )}
    </span>
  );
}

const MARKDOWN_COMPONENTS: Components = {
  h1: ({ children }) => (
    <h1 className="mt-5 mb-2.5 text-lg font-bold tracking-tight">{children}</h1>
  ),
  h2: ({ children }) => (
    <h2 className="mt-5 mb-2 text-base font-bold tracking-tight">{children}</h2>
  ),
  h3: ({ children }) => (
    <h3 className="mt-4 mb-1.5 text-[15px] font-semibold">{children}</h3>
  ),
  h4: ({ children }) => (
    <h4 className="mt-3 mb-1 text-xs font-semibold uppercase tracking-wide">
      {children}
    </h4>
  ),
  p: ({ children }) => (
    <p className="at-text-support my-3 text-[15px] leading-[1.72]">
      {children}
    </p>
  ),
  strong: ({ children }) => (
    <strong className="font-semibold" style={{ color: "var(--text-default)" }}>
      {children}
    </strong>
  ),
  em: ({ children }) => <em className="italic">{children}</em>,
  del: ({ children }) => (
    <del className="line-through opacity-75">{children}</del>
  ),
  a: ({ href, children }) => <TextLink href={href}>{children}</TextLink>,
  ul: ({ children }) => (
    <ul className="at-text-support my-3 list-disc space-y-1.5 pl-5 text-[15px] leading-[1.7] [&_ol]:my-1.5 [&_ul]:my-1.5 [&_ul]:list-[circle] [&_ul_ul]:list-[square]">
      {children}
    </ul>
  ),
  ol: ({ children }) => (
    <ol className="at-text-support my-3 list-decimal space-y-1.5 pl-5 text-[15px] leading-[1.7] [&_ol]:my-1.5 [&_ul]:my-1.5 [&_ul]:list-[circle]">
      {children}
    </ol>
  ),
  li: ({ children }) => <li className="pl-1 [&>p]:my-1">{children}</li>,
  blockquote: ({ children }) => (
    <blockquote
      className="at-subtle at-text-support my-4 border-l-2 px-4 py-2.5 text-[15px] leading-[1.7] italic"
      style={{ borderLeftColor: "var(--accent-bg)" }}
    >
      {children}
    </blockquote>
  ),
  hr: () => <hr className="at-border-subtle my-5 border-t" />,
  code: ({ className, children }) => {
    const isMermaid = Boolean(
      className && /\blanguage-mermaid\b/.test(className),
    );
    if (isMermaid) {
      return <InlineMermaidBlock source={String(children)} />;
    }
    const isBlock = Boolean(className && /(?:language-|hljs)/.test(className));
    if (isBlock) {
      return (
        <code
          className={`hljs font-mono text-[13px] leading-relaxed ${className ?? ""}`}
        >
          {children}
        </code>
      );
    }
    return (
      <code
        className="at-subtle border px-1.5 py-0.5 font-mono text-[0.88em]"
        style={{ color: "var(--text-default)" }}
      >
        {children}
      </code>
    );
  },
  pre: ({ children }) => {
    const child = children as {
      props?: { className?: string; children?: unknown };
    } | null;
    if (
      child?.props?.className &&
      /\blanguage-mermaid\b/.test(child.props.className)
    ) {
      return <InlineMermaidBlock source={String(child.props.children ?? "")} />;
    }
    return (
      <pre className="at-subtle my-4 whitespace-pre-wrap wrap-anywhere border p-4 font-mono text-[13px] leading-relaxed">
        {children}
      </pre>
    );
  },
  table: ({ children }) => (
    // biome-ignore lint/a11y/useSemanticElements: A fieldset is for form controls.
    <div
      role="group"
      aria-label="Scrollable table"
      // biome-ignore lint/a11y/noNoninteractiveTabindex: Keyboard users need to scroll wide tables.
      tabIndex={0}
      className="my-4 overflow-x-auto"
    >
      <table className="at-border w-full border-collapse border text-left text-[13px] leading-relaxed">
        {children}
      </table>
    </div>
  ),
  thead: ({ children }) => <thead className="at-subtle">{children}</thead>,
  tbody: ({ children }) => <tbody>{children}</tbody>,
  tr: ({ children }) => (
    <tr className="at-border-subtle border-b">{children}</tr>
  ),
  th: ({ children }) => (
    <th className="at-border border px-3 py-2 font-semibold">{children}</th>
  ),
  td: ({ children }) => (
    <td className="at-border at-text-support border px-3 py-2 align-top">
      {children}
    </td>
  ),
  input: ({ type, checked, ...rest }) => {
    if (type === "checkbox") {
      return (
        <input
          type="checkbox"
          checked={Boolean(checked)}
          readOnly
          className="mr-1.5 align-middle"
          {...rest}
        />
      );
    }
    return <input type={type} {...rest} />;
  },
};

interface MarkdownViewerProps {
  readonly content: string;
  readonly inline?: boolean;
  readonly snapshot?: ClientSnapshot;
  readonly comments?: readonly Comment[];
  readonly onSelectTarget?: (target: CommentTarget) => void;
  readonly onNavigatePage?: (slug: string) => void;
  /** Whether nothing that the text shows can be changed. */
  readonly readOnly?: boolean;
  /** Shows a block of a page. Archived pages have none. */
  readonly renderBlock?: (name: string, playbook: string) => ReactNode;
}

interface Segment {
  readonly key: string;
  readonly content: string | Placeholder;
}

function splitPlaceholders(text: string): readonly Segment[] {
  const segments: Segment[] = [];
  const lines = text.split("\n");
  let buf: string[] = [];
  let inFence = false;
  let seq = 0;

  const flush = () => {
    const content = buf.join("\n").trim();
    if (content) segments.push({ key: `md-${++seq}`, content });
    buf = [];
  };

  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      buf.push(line);
      continue;
    }
    const placeholder = inFence ? null : parsePlaceholder(line);
    if (placeholder) {
      flush();
      segments.push({
        key: `${placeholderText(placeholder)}-${++seq}`,
        content: placeholder,
      });
      continue;
    }
    buf.push(line);
  }
  flush();
  return segments;
}

export function MarkdownViewer({
  content,
  inline = false,
  snapshot,
  comments = [],
  onSelectTarget,
  onNavigatePage,
  readOnly = false,
  renderBlock,
}: MarkdownViewerProps) {
  const components: Components = onNavigatePage
    ? {
        ...MARKDOWN_COMPONENTS,
        code: ({ className, children }) => {
          const isMermaid = Boolean(
            className && /\blanguage-mermaid\b/.test(className),
          );
          if (isMermaid) {
            return (
              <InlineMermaidBlock
                source={String(children)}
                onNavigatePage={onNavigatePage}
              />
            );
          }
          const isBlock = Boolean(
            className && /(?:language-|hljs)/.test(className),
          );
          if (isBlock) {
            return (
              <code
                className={`hljs font-mono text-[13px] leading-relaxed ${className ?? ""}`}
              >
                {children}
              </code>
            );
          }
          return (
            <code
              className="at-subtle border px-1.5 py-0.5 font-mono text-[0.88em]"
              style={{ color: "var(--text-default)" }}
            >
              {children}
            </code>
          );
        },
        pre: ({ children }) => {
          const child = children as {
            props?: { className?: string; children?: unknown };
          } | null;
          if (
            child?.props?.className &&
            /\blanguage-mermaid\b/.test(child.props.className)
          ) {
            return (
              <InlineMermaidBlock
                source={String(child.props.children ?? "")}
                onNavigatePage={onNavigatePage}
              />
            );
          }
          return (
            <pre className="at-subtle my-4 whitespace-pre-wrap wrap-anywhere border p-4 font-mono text-[13px] leading-relaxed">
              {children}
            </pre>
          );
        },
        a: ({ href, children }) => {
          const pageMatch = href?.match(/^(?:page:|#page:)([a-zA-Z0-9._-]+)$/);
          if (pageMatch?.[1]) {
            const targetSlug = pageMatch[1];
            return (
              <button
                type="button"
                onClick={() => onNavigatePage(targetSlug)}
                className="inline cursor-pointer text-left font-medium underline hover:opacity-80"
                style={{ color: "var(--accent-text)" }}
              >
                {children}
              </button>
            );
          }
          return <TextLink href={href}>{children}</TextLink>;
        },
      }
    : MARKDOWN_COMPONENTS;

  if (inline) {
    // Prevent headings like "1. Foo" or "- Foo" from being parsed as indented <ol>/<ul> lists.
    const safeInline = content.replace(/^(\s*\d+)\.(\s+)/, "$1\\.$2");
    return (
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        urlTransform={(url) =>
          /^(?:page:|#page:)[a-zA-Z0-9._-]+$/.test(url) ? url : url
        }
        components={{
          ...components,
          p: ({ children }) => <span>{children}</span>,
          ol: ({ children }) => <span>{children}</span>,
          ul: ({ children }) => <span>{children}</span>,
          li: ({ children }) => <span>{children}</span>,
        }}
      >
        {safeInline}
      </ReactMarkdown>
    );
  }

  const segments = splitPlaceholders(content);
  return (
    <div className="at-markdown" data-atelier-component="markdown-viewer">
      {segments.map((seg) => {
        if (typeof seg.content !== "string") {
          const { playbook, kind, id } = seg.content;
          if (kind === "block") {
            return (
              <div key={seg.key} className="my-3">
                {renderBlock?.(id, playbook) ?? (
                  <div className="at-subtle at-text-muted border px-3 py-2 font-mono text-xs">
                    Block <code>{id}</code> has no active items to render right
                    now.
                  </div>
                )}
              </div>
            );
          }
          const Shown = resolvePlaceholder(seg.content);
          if (!Shown) {
            return (
              <div
                key={seg.key}
                className="at-subtle at-text-muted my-3 border px-3 py-2 font-mono text-xs"
              >
                "{playbook}" shows nothing for{" "}
                <code>{placeholderText(seg.content)}</code>
              </div>
            );
          }
          return (
            <div key={seg.key} className="my-3">
              <Shown
                kind={kind}
                id={id}
                {...(snapshot ? { snapshot } : {})}
                comments={comments}
                {...(readOnly ? { readOnly } : {})}
                {...(onSelectTarget ? { onSelectTarget } : {})}
                {...(onNavigatePage ? { onNavigatePage } : {})}
              />
            </div>
          );
        }
        return (
          <ReactMarkdown
            key={seg.key}
            remarkPlugins={[remarkGfm]}
            rehypePlugins={[
              [rehypeHighlight, { detect: true, ignoreMissing: true }],
            ]}
            urlTransform={(url) =>
              /^(?:page:|#page:)[a-zA-Z0-9._-]+$/.test(url) ? url : url
            }
            components={components}
          >
            {seg.content}
          </ReactMarkdown>
        );
      })}
    </div>
  );
}
