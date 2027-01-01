import { Maximize2, Minimize2, ZoomIn, ZoomOut } from "lucide-react";
import type { Root } from "mdast";
import type { RenderResult } from "mermaid";
import {
  type CSSProperties,
  createContext,
  Fragment,
  memo,
  type ReactNode,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import ReactMarkdown, { type Components, type Options } from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import remarkGfm from "remark-gfm";
import {
  type Comment,
  type CommentTarget,
  type Placeholder,
  parsePlaceholder,
  placeholderText,
} from "../../../model/index.ts";
import { safeDecode } from "../../shared/navigation.ts";
import type { ClientSnapshot } from "../api.ts";
import {
  addressHere,
  addressOfPageLink,
  hrefOf,
  inAtelier,
  openAddress,
} from "../browser-address.ts";
import { resolvePlaceholder } from "../extending/block-registry.ts";
import { lightUp } from "../light-up.ts";
import { AtelierLink } from "./AtelierLink.tsx";
import { drawDiagram } from "./draw-diagram.ts";
import { HeadingLink } from "./HeadingLink.tsx";
import { splitIntoBlocks } from "./markdown-blocks.ts";
import { useIsDark } from "./use-is-dark.ts";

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

/** What opens a page that a text names, if it is not a link to an address. */
const OpenPage = createContext<((slug: string) => void) | undefined>(undefined);

const PAGE_LINK = /^#?page:([a-zA-Z0-9._-]+)$/;

/** Lets the links in a drawing open in this tab. */
function connectLinks(
  container: Element,
  openPage: ((slug: string) => void) | undefined,
): void {
  for (const link of container.querySelectorAll("a")) {
    const href = link.getAttribute("href") ?? link.getAttribute("xlink:href");
    const address = inAtelier(href ?? undefined);
    const slug = href?.match(PAGE_LINK)?.[1];
    if (address) {
      link.setAttribute("href", hrefOf(address));
      link.removeAttribute("xlink:href");
    } else if (slug && openPage) link.style.cursor = "pointer";
    else continue;
    link.removeAttribute("target");
    link.addEventListener("click", (ev) => {
      ev.preventDefault();
      if (address) openAddress(address);
      else if (slug) openPage?.(slug);
    });
  }
}

function InlineMermaidBlock({ source }: { readonly source: string }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState<{
    readonly source: string;
    readonly problem: string;
  } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [expanded, setExpanded] = useState(false);
  const isDark = useIsDark();
  const openPage = useContext(OpenPage);

  // Before the browser paints, so that a diagram that was drawn before is there at once.
  useLayoutEffect(() => {
    let cancelled = false;
    const show = ({ svg, bindFunctions }: RenderResult) => {
      const container = containerRef.current;
      if (cancelled || !container) return;
      const isUpdate = container.childElementCount > 0;
      container.innerHTML = svg;
      bindFunctions?.(container);
      const svgEl = container.querySelector("svg");
      if (svgEl) sizeDiagram(svgEl);
      connectLinks(container, openPage);
      if (isUpdate) lightUp([container]);
    };
    const drawing = drawDiagram(source, isDark);
    if (drawing instanceof Promise) {
      drawing.then(show, (err: unknown) => {
        if (!cancelled) {
          const problem = err instanceof Error ? err.message : String(err);
          setFailed({ source, problem });
        }
      });
    } else show(drawing);
    return () => {
      cancelled = true;
    };
  }, [source, isDark, openPage]);

  if (failed?.source === source) {
    return (
      <div className="at-subtle my-4 border p-3 text-xs">
        <div
          className="mb-1 font-mono text-[10px]"
          style={{ color: "var(--danger-text)" }}
        >
          Mermaid render error: {failed.problem}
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
  const openPage = useContext(OpenPage);
  const slug = href?.match(PAGE_LINK)?.[1];
  if (slug && openPage) {
    return (
      <button
        type="button"
        onClick={() => openPage(slug)}
        className="inline cursor-pointer text-left font-medium underline hover:opacity-80"
        style={{ color: "var(--accent-text)" }}
      >
        {children}
      </button>
    );
  }
  const address =
    inAtelier(href) ??
    addressOfPageLink(href) ??
    (href?.startsWith("#") ? addressHere(safeDecode(href.slice(1))) : null);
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

/** A heading with a link to it, if the text that it belongs to has such links. */
const heading =
  (Tag: "h1" | "h2" | "h3", className: string) =>
  ({
    id,
    children,
  }: {
    readonly id?: string | undefined;
    readonly children?: ReactNode;
  }) => (
    <Tag {...(id ? { id } : {})} className={`at-heading ${className}`}>
      {id && <HeadingLink anchor={id} />}
      {children}
    </Tag>
  );

const MARKDOWN_COMPONENTS: Components = {
  h1: heading("h1", "mt-5 mb-2.5 text-lg font-bold tracking-tight"),
  h2: heading("h2", "mt-5 mb-2 text-base font-bold tracking-tight"),
  h3: heading("h3", "mt-4 mb-1.5 text-[15px] font-semibold"),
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

const INLINE_COMPONENTS: Components = {
  ...MARKDOWN_COMPONENTS,
  p: ({ children }) => <span>{children}</span>,
  ol: ({ children }) => <span>{children}</span>,
  ul: ({ children }) => <span>{children}</span>,
  li: ({ children }) => <span>{children}</span>,
};

const REMARK_PLUGINS = [remarkGfm];
const REHYPE_PLUGINS: Options["rehypePlugins"] = [
  [rehypeHighlight, { detect: true, ignoreMissing: true }],
];
/** React makes links safe itself, and would remove `page:`. */
const keepUrl = (url: string) => url;

/** Gives the headings their ids, in the order of the text. */
const nameHeadings = (anchors: readonly string[]) => () => (tree: Root) => {
  const left = [...anchors];
  for (const node of tree.children) {
    if (node.type !== "heading" || node.depth > 3) continue;
    const id = left.shift();
    if (id) node.data = { ...node.data, hProperties: { id } };
  }
};

/** It is drawn again only if its text changes. */
const Block = memo(function Block({
  content,
  anchors,
}: {
  readonly content: string;
  /** With a space between them. */
  readonly anchors: string;
}) {
  return (
    <ReactMarkdown
      remarkPlugins={
        anchors
          ? [...REMARK_PLUGINS, nameHeadings(anchors.split(" "))]
          : REMARK_PLUGINS
      }
      rehypePlugins={REHYPE_PLUGINS}
      urlTransform={keepUrl}
      components={MARKDOWN_COMPONENTS}
    >
      {content}
    </ReactMarkdown>
  );
});

const Blocks = memo(function Blocks({
  content,
  linkHeadings,
}: {
  readonly content: string;
  readonly linkHeadings: boolean;
}) {
  return splitIntoBlocks(content).map(({ key, content: text, anchors }) => (
    <Fragment key={key}>
      <Block content={text} anchors={linkHeadings ? anchors.join(" ") : ""} />
      {"\n"}
    </Fragment>
  ));
});

const InlineText = memo(function InlineText({
  content,
}: {
  readonly content: string;
}) {
  return (
    <ReactMarkdown
      remarkPlugins={REMARK_PLUGINS}
      urlTransform={keepUrl}
      components={INLINE_COMPONENTS}
    >
      {/* Headings such as "1. Foo" are no lists. */}
      {content.replace(/^(\s*\d+)\.(\s+)/, "$1\\.$2")}
    </ReactMarkdown>
  );
});

interface MarkdownViewerProps {
  readonly content: string;
  readonly inline?: boolean;
  readonly snapshot?: ClientSnapshot;
  readonly comments?: readonly Comment[];
  readonly onSelectTarget?: (target: CommentTarget) => void;
  readonly onNavigatePage?: (slug: string) => void;
  /** Whether nothing that the text shows can be changed. */
  readonly readOnly?: boolean;
  /** Whether a link can lead to each heading. Only for the main text of a view. */
  readonly linkHeadings?: boolean;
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
  const placed = new Map<string, number>();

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
      const name = placeholderText(placeholder);
      const before = placed.get(name) ?? 0;
      placed.set(name, before + 1);
      segments.push({ key: `${name}-${before}`, content: placeholder });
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
  linkHeadings = false,
  renderBlock,
}: MarkdownViewerProps) {
  // A caller often gives a new function each time, and the text does not depend on which one.
  const latest = useRef(onNavigatePage);
  latest.current = onNavigatePage;
  const opensPages = onNavigatePage !== undefined;
  const openPage = useMemo(
    () => (opensPages ? (slug: string) => latest.current?.(slug) : undefined),
    [opensPages],
  );

  if (inline) {
    return (
      <OpenPage value={openPage}>
        <InlineText content={content} />
      </OpenPage>
    );
  }

  const segments = splitPlaceholders(content);
  return (
    <OpenPage value={openPage}>
      <div className="at-markdown" data-atelier-component="markdown-viewer">
        {segments.map((seg) => {
          if (typeof seg.content !== "string") {
            const { playbook, kind, id } = seg.content;
            if (kind === "block") {
              return (
                <div key={seg.key} className="my-3">
                  {renderBlock?.(id, playbook) ?? (
                    <div className="at-subtle at-text-muted border px-3 py-2 font-mono text-xs">
                      Block <code>{id}</code> has no active items to render
                      right now.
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
            <Blocks
              key={seg.key}
              content={seg.content}
              linkHeadings={linkHeadings}
            />
          );
        })}
      </div>
    </OpenPage>
  );
}
