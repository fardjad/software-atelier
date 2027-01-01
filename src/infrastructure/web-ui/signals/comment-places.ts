import {
  type Comment,
  findQuote,
  type TextSelectionMetadata,
} from "../../../model/index.ts";

const ARTIFACT = "data-atelier-artifact";
const SAVED_CONTENT = "[data-atelier-saved-content='true']";
const EXCLUDED_CONTENT =
  "[data-atelier-saved-content='false'], [data-atelier-artifact], [data-atelier-component='inline-mermaid'], [data-atelier-component='section-mark'], button, svg, script, style, textarea, select";
const NO_TEXT = "script, style, textarea, select";
/** A mark in these would break them, or would take the click away. */
const NO_MARK = "button, svg text, mark[data-comment-id]";

/** True when a DOM node lies inside saved page content and not inside generated/embedded UI. */
export function isNodeInSavedContent(node: Node | null): boolean {
  const el = node instanceof Element ? node : (node?.parentElement ?? null);
  if (!el) return false;
  if (!el.closest(SAVED_CONTENT)) return false;
  return !el.closest(EXCLUDED_CONTENT);
}

/** True when the entire selection range lies within saved page content. */
export function isRangeInSavedContent(range: Range): boolean {
  if (
    !isNodeInSavedContent(range.startContainer) ||
    !isNodeInSavedContent(range.endContainer)
  ) {
    return false;
  }
  const root =
    range.commonAncestorContainer instanceof Element
      ? range.commonAncestorContainer
      : range.commonAncestorContainer.parentElement;
  if (!root) return false;
  const walker = root.ownerDocument.createTreeWalker(root, 4 /* text */);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.nodeValue?.trim()) continue;
    if (!range.intersectsNode(n)) continue;
    if (!isNodeInSavedContent(n)) return false;
  }
  return true;
}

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

/**
 * Marks the text that a comment quotes, and returns how to undo that. Null means that the text is
 * not there. React still owns the text that it drew, so that text stays where it is and only gets
 * shorter. Undo the newest mark first.
 */
export function markQuote(
  place: Element,
  selection: TextSelectionMetadata,
  createMark: () => HTMLElement,
): (() => void) | null {
  const onlySaved =
    selection.savedAnchor === true &&
    Boolean(place.querySelector(SAVED_CONTENT));
  const nodes: { readonly node: Text; readonly start: number }[] = [];
  let text = "";
  const walker = place.ownerDocument.createTreeWalker(place, 4 /* text */);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (onlySaved) {
      if (!isNodeInSavedContent(n)) continue;
    } else if (n.parentElement?.closest(NO_TEXT)) {
      continue;
    }
    nodes.push({ node: n as Text, start: text.length });
    text += n.nodeValue ?? "";
  }
  const found = findQuote(text, selection);
  if (!found) return null;

  const undo: (() => void)[] = [];
  // A quote can go through several elements, such as text with `code` in it.
  for (const { node, start } of nodes) {
    const from = Math.max(found.start - start, 0);
    const to = Math.min(found.end - start, node.length);
    if (from >= to || !node.data.slice(from, to).trim()) continue;
    if (node.parentElement?.closest(NO_MARK)) continue;
    const whole = node.data;
    const before = whole.slice(0, from);
    const mark = createMark();
    mark.textContent = whole.slice(from, to);
    const rest = place.ownerDocument.createTextNode(whole.slice(to));
    node.data = before;
    node.after(mark, rest);
    undo.push(() => {
      mark.remove();
      rest.remove();
      // React can have put another text there.
      if (node.data === before) node.data = whole;
    });
  }
  return () => {
    for (const one of undo.reverse()) one();
  };
}
