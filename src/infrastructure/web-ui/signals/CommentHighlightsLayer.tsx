import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Comment, CommentTarget } from "../../../model/index.ts";
import { markQuote, shownPlaceOf } from "./comment-places.ts";

interface SpotlightBox {
  readonly top: number;
  readonly left: number;
  readonly width: number;
  readonly height: number;
  readonly label: string;
  readonly tone: "accent" | "warn";
}

interface CommentHighlightsLayerProps {
  readonly comments: readonly Comment[];
  readonly activeCommentId: string | null;
  readonly hoveredCommentId: string | null;
  readonly selectedTarget: CommentTarget | null;
  readonly viewKey: string;
  readonly onClickMark: (commentId: string) => void;
  /** Gets the ids of the comments whose text is no longer in the page or record that is shown. */
  readonly onUnanchored: (commentIds: readonly string[]) => void;
}

function createMarkFor(comment: Comment): HTMLElement {
  const mark = document.createElement("mark");
  mark.className = "at-comment-mark";
  mark.dataset.commentId = comment.id;
  mark.title = `Comment (${comment.status}): ${comment.body}`;
  return mark;
}

export function resolveTargetElement(target: CommentTarget): Element | null {
  if (target.kind === "page") {
    return document.getElementById(`page-${target.id}`);
  }
  if (target.kind === "section") {
    const [slug, headingText] = target.id.split("#");
    if (slug && headingText) {
      const pageEl = document.getElementById(`page-${slug}`);
      if (pageEl) {
        const sections = Array.from(
          pageEl.querySelectorAll<HTMLElement>("[data-atelier-section]"),
        );
        const found = sections.find((s) => {
          const h = s.querySelector("h1, h2, h3, h4");
          return h?.textContent?.trim() === headingText.trim();
        });
        if (found) return found;
      }
    }
  }
  if (target.selector) {
    try {
      const matched = document.querySelector(target.selector);
      if (matched) return matched;
    } catch {
      // Ignore invalid selector and continue to generic target lookup
    }
  }
  const explicitTarget = document.querySelector(
    `[data-atelier-target="${CSS.escape(`${target.kind}:${target.id}`)}"]`,
  );
  if (explicitTarget) return explicitTarget;

  const byPrefixedId = document.getElementById(`${target.kind}-${target.id}`);
  if (byPrefixedId) return byPrefixedId;

  const colonIdx = target.id.indexOf(":");
  const innerId = colonIdx >= 0 ? target.id.slice(colonIdx + 1) : target.id;
  return (
    document.querySelector(`[data-id="${CSS.escape(target.id)}"]`) ??
    document.querySelector(`[data-id="${CSS.escape(innerId)}"]`)
  );
}

export function CommentHighlightsLayer({
  comments,
  activeCommentId,
  hoveredCommentId,
  selectedTarget,
  viewKey,
  onClickMark,
  onUnanchored,
}: CommentHighlightsLayerProps) {
  const [spotlight, setSpotlight] = useState<SpotlightBox | null>(null);
  const onClickMarkRef = useRef(onClickMark);
  onClickMarkRef.current = onClickMark;
  const onUnanchoredRef = useRef(onUnanchored);
  onUnanchoredRef.current = onUnanchored;
  const focusedId = hoveredCommentId ?? activeCommentId;

  // 1. Decorate active text-selection comments directly inside <main> as clickable <mark> highlights
  useLayoutEffect(() => {
    void viewKey;
    const main = document.querySelector("main");
    if (!main) return;

    const missing = new Set(
      comments.filter(
        (c) => c.status !== "resolved" && c.target.kind === "text-selection",
      ),
    );
    let marked: {
      readonly comment: Comment;
      readonly marks: readonly (readonly [HTMLElement, string | null])[];
      readonly undo: () => void;
    }[] = [];

    const removeAll = () => {
      for (const { comment, undo } of marked.reverse()) {
        undo();
        missing.add(comment);
      }
      marked = [];
    };
    /** Leaves the marks alone as long as the text around them stays. */
    const update = () => {
      const isIntact = marked.every(({ marks }) =>
        marks.every(
          ([mark, text]) => mark.isConnected && mark.textContent === text,
        ),
      );
      if (!isIntact) removeAll();
      const lost: string[] = [];
      for (const c of missing) {
        const selection = c.target.textSelection;
        if (!selection) continue;
        const place = shownPlaceOf(c, main);
        const marks: HTMLElement[] = [];
        const undo = markQuote(place ?? main, selection, () => {
          const mark = createMarkFor(c);
          marks.push(mark);
          return mark;
        });
        if (undo) {
          marked.push({
            comment: c,
            marks: marks.map((mark) => [mark, mark.textContent]),
            undo,
          });
          missing.delete(c);
        } else if (place) {
          // Without the page or record on the screen, nobody can say whether the text is still there.
          lost.push(c.id);
        }
      }
      onUnanchoredRef.current(lost);
    };
    update();

    // Some parts of a page, such as diagrams, appear later.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const observer = new MutationObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        update();
        observer.takeRecords();
      }, 300);
    });
    observer.observe(main, {
      childList: true,
      characterData: true,
      subtree: true,
    });

    const handleClick = (e: Event) => {
      const target = e.target as HTMLElement | null;
      const mark = target?.closest<HTMLElement>("mark[data-comment-id]");
      if (mark?.dataset.commentId) {
        e.stopPropagation();
        onClickMarkRef.current(mark.dataset.commentId);
      }
    };

    main.addEventListener("click", handleClick);
    return () => {
      clearTimeout(timer);
      observer.disconnect();
      main.removeEventListener("click", handleClick);
      removeAll();
    };
  }, [comments, viewKey]);

  useLayoutEffect(() => {
    void comments;
    void viewKey;
    if (!focusedId) return;
    const marks = document.querySelectorAll(
      `mark[data-comment-id="${CSS.escape(focusedId)}"]`,
    );
    for (const mark of marks) mark.classList.add("at-comment-mark-active");
    return () => {
      for (const mark of marks) mark.classList.remove("at-comment-mark-active");
    };
  }, [comments, focusedId, viewKey]);

  // 2. Render a crisp sharp-corner spotlight box for either the focused comment OR the currently selected composer target
  useEffect(() => {
    void viewKey;
    const computeSpotlight = () => {
      if (focusedId) {
        const c = comments.find((x) => x.id === focusedId);
        if (c) {
          if (c.target.kind === "text-selection") {
            const mark = document.querySelector<HTMLElement>(
              `mark[data-comment-id="${CSS.escape(c.id)}"]`,
            );
            if (mark) {
              const r = mark.getBoundingClientRect();
              if (r.width > 0 && r.height > 0) {
                setSpotlight({
                  top: r.top - 3,
                  left: r.left - 3,
                  width: r.width + 6,
                  height: r.height + 6,
                  label: `Comment (${c.status})`,
                  tone: "accent",
                });
                return;
              }
            }
          }
          if (c.target.region) {
            const reg = c.target.region;
            setSpotlight({
              top: reg.y,
              left: reg.x,
              width: reg.width,
              height: reg.height,
              label: c.target.label ?? "Captured Area",
              tone: "accent",
            });
            return;
          }
          const el = resolveTargetElement(c.target);
          if (el) {
            const r = el.getBoundingClientRect();
            if (r.width > 0 && r.height > 0) {
              setSpotlight({
                top: r.top - 2,
                left: r.left - 2,
                width: r.width + 4,
                height: r.height + 4,
                label: c.target.label ?? c.target.id,
                tone: "accent",
              });
              return;
            }
          }
        }
      }

      if (selectedTarget) {
        if (selectedTarget.region) {
          const reg = selectedTarget.region;
          setSpotlight({
            top: reg.y,
            left: reg.x,
            width: reg.width,
            height: reg.height,
            label: `Commenting on: ${selectedTarget.label ?? selectedTarget.id}`,
            tone: "warn",
          });
          return;
        }
        const el = resolveTargetElement(selectedTarget);
        if (el) {
          const r = el.getBoundingClientRect();
          if (r.width > 0 && r.height > 0) {
            setSpotlight({
              top: r.top - 2,
              left: r.left - 2,
              width: r.width + 4,
              height: r.height + 4,
              label: `Commenting on: ${selectedTarget.label ?? selectedTarget.id}`,
              tone: "warn",
            });
            return;
          }
        }
      }

      setSpotlight(null);
    };

    computeSpotlight();
    window.addEventListener("scroll", computeSpotlight, true);
    window.addEventListener("resize", computeSpotlight);
    return () => {
      window.removeEventListener("scroll", computeSpotlight, true);
      window.removeEventListener("resize", computeSpotlight);
    };
  }, [comments, focusedId, selectedTarget, viewKey]);

  if (!spotlight) return null;

  const borderColor =
    spotlight.tone === "accent" ? "var(--accent-bg)" : "var(--warn-border)";
  const bgColor =
    spotlight.tone === "accent"
      ? "color-mix(in srgb, var(--accent-bg) 10%, transparent)"
      : "color-mix(in srgb, var(--warn-border) 10%, transparent)";
  const badgeBg =
    spotlight.tone === "accent" ? "var(--accent-bg)" : "var(--warn-border)";

  return (
    <div
      data-comment-spotlight
      style={{
        top: spotlight.top,
        left: spotlight.left,
        width: spotlight.width,
        height: spotlight.height,
        borderColor,
        backgroundColor: bgColor,
      }}
      className="pointer-events-none fixed z-30 border-2 transition-all duration-100"
    >
      <span
        style={{ backgroundColor: badgeBg }}
        className="absolute -top-5 left-0 max-w-xs truncate px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white"
      >
        {spotlight.label}
      </span>
    </div>
  );
}
