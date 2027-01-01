/**
 * Shows for a moment what an update changed. It compares the text on the screen before and after,
 * so it works for every view, also for those of extensions.
 */
import { flushSync } from "react-dom";

const MS = 2200;

/** Parts of a line of text. They light up with the whole line. */
const IN_LINE = new Set(
  "A ABBR B CODE DEL EM I KBD MARK S SMALL SPAN STRONG SUB SUP".split(" "),
);
const WITHOUT_TEXT =
  "svg, script, style, textarea, select, [data-atelier-quiet]";

/** Each element that has text of its own, with that text, and without what other elements in it say. */
type Texts = ReadonlyMap<Element, string>;

function textsIn(root: Element): Texts {
  const texts = new Map<Element, string>();
  const walker = root.ownerDocument.createTreeWalker(
    root,
    5 /* elements and text */,
    (node) =>
      node.nodeType === 1 && (node as Element).matches(WITHOUT_TEXT)
        ? 2 /* skip it and all in it */
        : 1,
  );
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeType !== 3 || !node.nodeValue?.trim()) continue;
    let el = node.parentElement;
    while (el && el !== root && IN_LINE.has(el.tagName)) el = el.parentElement;
    if (el) texts.set(el, (texts.get(el) ?? "") + node.nodeValue);
  }
  return texts;
}

/** What has another text than before. Something that only moved does not count. */
function changedIn(root: Element, before: Texts, after: Texts): Element[] {
  const gone = new Map<string, number>();
  for (const [el, text] of before) {
    if (after.get(el) !== text) gone.set(text, (gone.get(text) ?? 0) + 1);
  }
  const changed = new Set<Element>();
  for (const [el, text] of after) {
    if (before.get(el) === text) continue;
    const moved = gone.get(text) ?? 0;
    if (moved > 0) gone.set(text, moved - 1);
    else changed.add(el);
  }
  // A whole new card lights up as one, and not each line in it.
  const was = new Set<Element>([root]);
  for (const el of before.keys()) {
    for (let up: Element | null = el; up && !was.has(up); up = up.parentElement)
      was.add(up);
  }
  const unchanged = [...after.keys()].filter((el) => !changed.has(el));
  const whole = new Set<Element>();
  for (const el of changed) {
    let top = el;
    for (
      let up = el.parentElement;
      up && !was.has(up) && !unchanged.some((other) => up?.contains(other));
      up = up.parentElement
    ) {
      top = up;
    }
    whole.add(top);
  }
  return [...whole].filter(
    (el) => ![...whole].some((other) => other !== el && other.contains(el)),
  );
}

/** Updates the screen at once, and returns what is different on it. */
export function updateAndCompare(
  root: Element,
  update: () => void,
): readonly Element[] {
  const before = textsIn(root);
  flushSync(update);
  return changedIn(root, before, textsIn(root));
}

let waiting: IntersectionObserver | undefined;

/** Tints something, as soon as it is on the screen. Nothing moves, and the tint fades. */
export function lightUp(elements: Iterable<Element>): void {
  // An old browser shows the change without an effect.
  if (typeof Element.prototype.animate !== "function") return;
  waiting ??= new IntersectionObserver((entries) => {
    for (const { isIntersecting, target } of entries) {
      if (!isIntersecting) continue;
      waiting?.unobserve(target);
      tint(target);
    }
  });
  for (const el of elements) waiting.observe(el);
}

/** What waited to be seen was about the view before. */
export function forgetWaiting(): void {
  waiting?.disconnect();
}

function tint(el: Element): void {
  const color = "color-mix(in srgb, var(--accent-bg) 24%, transparent)";
  const lit = { backgroundColor: color, boxShadow: `0 0 0 4px ${color}` };
  el.animate(
    [
      { ...lit, offset: 0 },
      { ...lit, offset: 0.35 },
      { boxShadow: "0 0 0 4px transparent", offset: 1 },
    ],
    { duration: MS, easing: "ease-out" },
  );
}
