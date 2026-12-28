import { SquareDashedMousePointer, X } from "lucide-react";
import {
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useState,
} from "react";
import type {
  CommentTarget,
  ScreenRegionMetadata,
} from "../../../../model/index.ts";
import { artifactAt } from "../comment-places.ts";

interface RegionCommentOverlayProps {
  readonly active: boolean;
  readonly onSelectRegion: (target: CommentTarget) => void;
  readonly onClose: () => void;
}

interface DrawnRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

interface DetectedRegion {
  readonly rect: DrawnRect;
  readonly label: string;
  readonly selector: string;
  readonly metadata: ScreenRegionMetadata;
}

function rectsOverlap(a: DrawnRect, b: DOMRect): boolean {
  if (b.width === 0 || b.height === 0) return false;
  return (
    a.x < b.right &&
    a.x + a.width > b.left &&
    a.y < b.bottom &&
    a.y + a.height > b.top
  );
}

function detectContextUnderRect(rect: DrawnRect): DetectedRegion {
  const candidates = Array.from(
    document.querySelectorAll<Element>(
      "[data-atelier-component], svg [data-id], article, section > div, h1, h2, h3, li",
    ),
  ).filter(
    (el) =>
      !el.closest("[data-region-overlay]") &&
      !el.closest("[data-self-dev-overlay]"),
  );

  const matchedComponents = new Set<string>();
  const textSnippets: string[] = [];
  let primarySelector = "main";

  // Sort smallest area first so most specific components/nodes win
  const overlapping = candidates
    .map((el) => ({ el, box: el.getBoundingClientRect() }))
    .filter(({ box }) => rectsOverlap(rect, box))
    .sort((a, b) => a.box.width * a.box.height - b.box.width * b.box.height);

  for (const { el } of overlapping) {
    const htmlEl = el as HTMLElement;
    const comp = htmlEl.dataset?.atelierComponent;
    const dataId = el.getAttribute("data-id");

    const targetAttr = el.getAttribute("data-atelier-target");
    if (targetAttr) {
      matchedComponents.add(targetAttr);
      if (primarySelector === "main") {
        primarySelector = `[data-atelier-target="${targetAttr}"]`;
      }
    } else if (dataId) {
      matchedComponents.add(`item:${dataId}`);
      if (primarySelector === "main") primarySelector = `[data-id="${dataId}"]`;
    } else if (comp && comp !== "app-shell") {
      matchedComponents.add(comp);
      if (primarySelector === "main")
        primarySelector = `[data-atelier-component="${comp}"]`;
    }

    const txt = el.textContent?.replace(/\s+/g, " ").trim();
    if (txt && txt.length > 0 && textSnippets.length < 4) {
      const clipped = txt.slice(0, 90);
      if (
        !textSnippets.some((s) => s.includes(clipped) || clipped.includes(s))
      ) {
        textSnippets.push(clipped);
      }
    }
  }

  const components = Array.from(matchedComponents).slice(0, 5);
  const textExcerpt = textSnippets.join(" · ").slice(0, 220);
  const label =
    components.length > 0
      ? `Area over ${components.slice(0, 2).join(", ")}${components.length > 2 ? ` +${components.length - 2}` : ""}`
      : textSnippets[0]
        ? `Area: "${textSnippets[0].slice(0, 36)}"`
        : `Screen region (${Math.round(rect.width)}×${Math.round(rect.height)})`;

  return {
    rect,
    label,
    selector: primarySelector,
    metadata: {
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      matchedComponents: components,
      ...(textExcerpt ? { textExcerpt } : {}),
    },
  };
}

export function RegionCommentOverlay({
  active,
  onSelectRegion,
  onClose,
}: RegionCommentOverlayProps) {
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(
    null,
  );
  const [draftRect, setDraftRect] = useState<DrawnRect | null>(null);

  // Freeze background dismiss/hover events while region capture is active
  useEffect(() => {
    if (!active) {
      setDragStart(null);
      setDraftRect(null);
      return;
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };

    const blockOutside = (event: Event) => {
      if (
        event.target instanceof Element &&
        event.target.closest("[data-region-overlay]")
      ) {
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
    };

    const blocked = [
      "focusout",
      "blur",
      "mouseout",
      "mouseleave",
      "pointerleave",
    ] as const;
    window.addEventListener("keydown", onKeyDown, true);
    for (const type of blocked) {
      window.addEventListener(type, blockOutside, true);
    }
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      for (const type of blocked) {
        window.removeEventListener(type, blockOutside, true);
      }
    };
  }, [active, onClose]);

  if (!active) return null;

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("[data-region-popover]")) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragStart({ x: e.clientX, y: e.clientY });
    setDraftRect({ x: e.clientX, y: e.clientY, width: 0, height: 0 });
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragStart) return;
    const x = Math.min(dragStart.x, e.clientX);
    const y = Math.min(dragStart.y, e.clientY);
    const width = Math.abs(e.clientX - dragStart.x);
    const height = Math.abs(e.clientY - dragStart.y);
    setDraftRect({ x, y, width, height });
  };

  const handlePointerUp = () => {
    if (!dragStart || !draftRect) return;
    setDragStart(null);
    const finalRect: DrawnRect =
      draftRect.width < 12 && draftRect.height < 12
        ? {
            x: Math.max(0, draftRect.x - 16),
            y: Math.max(0, draftRect.y - 16),
            width: 32,
            height: 32,
          }
        : draftRect;
    const detected = detectContextUnderRect(finalRect);
    const artifactId = artifactAt(
      finalRect.x + finalRect.width / 2,
      finalRect.y + finalRect.height / 2,
    );
    const target: CommentTarget = {
      kind: "screen-region",
      id: `region-${Date.now().toString(36)}`,
      label: detected.label,
      ...(artifactId ? { artifactId } : {}),
      selector: detected.selector,
      region: detected.metadata,
    };
    onSelectRegion(target);
    onClose();
  };

  return (
    <div
      data-region-overlay
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      className="fixed inset-0 z-50 cursor-crosshair"
      style={{ backgroundColor: "rgba(0, 0, 0, 0.14)" }}
    >
      <div
        data-region-popover
        className="at-surface fixed top-3 left-1/2 z-50 flex -translate-x-1/2 items-center gap-3 border px-4 py-2 text-xs"
      >
        <SquareDashedMousePointer
          className="h-4 w-4"
          style={{ color: "var(--accent-bg)" }}
        />
        <span className="font-semibold">
          Draw a rectangle over an area of the screen, or press Esc to stop
        </span>
        <button
          type="button"
          onClick={onClose}
          className="at-text-muted p-0.5 hover:opacity-70"
          aria-label="Cancel area selection"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {draftRect && (
        <div
          className="pointer-events-none fixed border-2"
          style={{
            left: draftRect.x,
            top: draftRect.y,
            width: draftRect.width,
            height: draftRect.height,
            borderColor: "var(--accent-bg)",
            backgroundColor:
              "color-mix(in srgb, var(--accent-bg) 14%, transparent)",
          }}
        />
      )}
    </div>
  );
}
