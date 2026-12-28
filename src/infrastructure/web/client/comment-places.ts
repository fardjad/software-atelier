import type { Comment, TextSelectionMetadata } from "../../../model/index.ts";
import { findQuote } from "./quote-match.ts";

const ARTIFACT = "data-atelier-artifact";
const NO_TEXT = "script, style, textarea, select";
/** A mark in these would break them, or would take the click away. */
const NO_MARK = "button, svg text, mark[data-comment-id]";

/** The record that is shown around an element, such as `record:<collection>:<id>`. */
export function artifactAround(el: Element | null): string | undefined {
  return el?.closest(`[${ARTIFACT}]`)?.getAttribute(ARTIFACT) ?? undefined;
}

/** The smallest record on the screen that contains a point. */
export function artifactAt(x: number, y: number): string | undefined {
  const around = Array.from(document.querySelectorAll(`[${ARTIFACT}]`))
    .map((el) => ({ el, box: el.getBoundingClientRect() }))
    .filter(
      ({ box }) =>
        x >= box.left && x <= box.right && y >= box.top && y <= box.bottom,
    )
    .sort((a, b) => a.box.width * a.box.height - b.box.width * b.box.height);
  return artifactAround(around[0]?.el ?? null);
}

/** The page or record that a comment on a text is about, if it is on the screen now. */
export function shownPlaceOf(
  { target }: Comment,
  main: Element,
): Element | null {
  const slug = target.textSelection?.pageSlug;
  if (slug) return main.querySelector(`#${CSS.escape(`page-${slug}`)}`);
  return target.artifactId
    ? main.querySelector(`[${ARTIFACT}="${CSS.escape(target.artifactId)}"]`)
    : null;
}

/** Marks the text that a comment quotes. False means that the text is not there. */
export function markQuote(
  place: Element,
  selection: TextSelectionMetadata,
  createMark: () => HTMLElement,
): boolean {
  const nodes: { readonly node: Text; readonly start: number }[] = [];
  let text = "";
  const walker = place.ownerDocument.createTreeWalker(place, 4 /* text */);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.parentElement?.closest(NO_TEXT)) continue;
    nodes.push({ node: n as Text, start: text.length });
    text += n.nodeValue ?? "";
  }
  const found = findQuote(text, selection);
  if (!found) return false;

  // A quote can go through several elements, such as text with `code` in it.
  for (const { node, start } of nodes) {
    const from = Math.max(found.start - start, 0);
    const to = Math.min(found.end - start, node.length);
    if (from >= to || !node.data.slice(from, to).trim()) continue;
    if (node.parentElement?.closest(NO_MARK)) continue;
    const part = from > 0 ? node.splitText(from) : node;
    if (to - from < part.length) part.splitText(to - from);
    const mark = createMark();
    part.replaceWith(mark);
    mark.append(part);
  }
  return true;
}
