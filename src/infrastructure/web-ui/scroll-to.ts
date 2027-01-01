/**
 * Brings something on the screen and keeps it there. What is above it can still grow, for example
 * because a diagram is drawn later, and what a link leads to is sometimes not drawn yet.
 */
import { lightUp } from "./light-up.ts";

/** How long the page can take to settle. */
const SETTLE_MS = 3000;
const BY_USER = ["wheel", "touchstart", "pointerdown", "keydown"] as const;

let stop = () => {};

/** Leaves the screen where it is now. */
export const stopScrolling = (): void => stop();

export function scrollToElement(
  find: () => Element | null | undefined,
  { block = "start" }: { readonly block?: ScrollLogicalPosition } = {},
): void {
  stop();
  const resized = new ResizeObserver(() => show());
  const added = new MutationObserver(() => look());
  const timer = setTimeout(() => stop(), SETTLE_MS);
  const byUser = () => stop();
  for (const type of BY_USER) window.addEventListener(type, byUser, true);
  stop = () => {
    stop = () => {};
    clearTimeout(timer);
    resized.disconnect();
    added.disconnect();
    for (const type of BY_USER) window.removeEventListener(type, byUser, true);
  };

  let found: Element | null | undefined;
  const show = () => void found?.scrollIntoView({ block });
  const look = () => {
    found = find();
    if (!found) return;
    added.disconnect();
    unfold(found);
    show();
    lightUp(partToNotice(found));
    // All that decides where it is, up to what scrolls.
    for (let el: Element | null = found; el; el = el.parentElement) {
      for (const sibling of el.parentElement?.children ?? []) {
        resized.observe(sibling);
      }
      if (el.tagName === "MAIN") break;
    }
  };
  look();
  if (!found) added.observe(document, { childList: true, subtree: true });
}

/** Scrolls to the element with this id, such as `recordAnchor(id)`. */
export const scrollToAnchor = (anchor: string): void =>
  scrollToElement(() => document.getElementById(anchor));

/** What a link leads to can be folded. */
function unfold(target: Element): void {
  for (
    let folded = target.closest("details");
    folded;
    folded = folded.parentElement?.closest("details") ?? null
  ) {
    folded.open = true;
  }
}

/** The heading of a section, and nothing of a whole screen, which nobody has to find. */
function partToNotice(target: Element): readonly Element[] {
  if (target.hasAttribute("data-atelier-screen")) return [];
  const heading = target.hasAttribute("data-atelier-section")
    ? target.querySelector(".at-heading")
    : null;
  return [heading ?? target];
}
