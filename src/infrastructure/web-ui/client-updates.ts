/**
 * Replaces code and styles in an open tab, without loading the page again. The parts of Atelier's
 * own code hold on to each other, so a new version replaces all of it: it loads and gets everything
 * ready while the old one is still there, and then takes its place at once.
 */
import type { ClientVersion } from "../protocol/client-version.ts";
import { hasUnsavedInput } from "./drafts.ts";
import { reloadExtensions } from "./extending/load-extensions.ts";

const PLACE = "__ATELIER_PREDECESSOR__";
const LOOK_AGAIN_MS = 500;

/** What the code that runs now offers to the one that replaces it. */
interface Predecessor {
  /** What the new code was loaded as. */
  readonly version: ClientVersion;
  /** Ends once nobody is in the middle of something. */
  readonly pause: () => Promise<void>;
  /** Takes everything off the screen. */
  readonly leave: () => void;
}

/** Set while this code is about to replace another one. */
const predecessor = (): Predecessor | undefined =>
  Reflect.get(globalThis, PLACE) as Predecessor | undefined;

let shown: ClientVersion | null = null;
let leave = () => {};
let last: Promise<void> = Promise.resolve();

/** The version that a tab starts with, as its first connection says. */
export function startWithVersion(version: ClientVersion | null): void {
  shown ??= version;
}

/** Replaces what is different in this tab. One after the other, and the newest one wins. */
export function followVersion(next: ClientVersion): Promise<void> {
  last = last
    .then(async () => {
      const now = shown;
      if (!now) return;
      if (next.styles !== now.styles) await replaceStyles(next.styles);
      if (next.code !== now.code) {
        // It brings the extensions as well.
        await loadSuccessor(next);
      } else if (next.extensions !== now.extensions) await reloadExtensions();
      shown = next;
    })
    .catch((error) => {
      // What was there still works. The next version tries again.
      console.error("[atelier] The new version could not be loaded:", error);
    });
  return last;
}

async function replaceStyles(version: string): Promise<void> {
  const old = document.querySelector<HTMLLinkElement>(
    'link[rel="stylesheet"][href*="styles.css"]',
  );
  if (!old) return;
  const next = old.cloneNode() as HTMLLinkElement;
  next.href = withVersion(old.href, version);
  const { promise, resolve, reject } = Promise.withResolvers<void>();
  next.onload = () => resolve();
  next.onerror = () => reject(new Error("The styles did not load."));
  // Both are there for a moment, so nothing is ever without styles.
  old.after(next);
  try {
    await promise;
    old.remove();
  } catch (error) {
    next.remove();
    throw error;
  }
}

function withVersion(address: string, version: string): string {
  const url = new URL(address);
  url.searchParams.set("v", version);
  return url.href;
}

async function loadSuccessor(version: ClientVersion): Promise<void> {
  const script = document.querySelector<HTMLScriptElement>(
    'script[type="module"][src*="client.js"]',
  );
  if (!script) return;
  Reflect.set(globalThis, PLACE, {
    version,
    pause: untilPaused,
    leave: () => leave(),
  } satisfies Predecessor);
  await import(withVersion(script.src, version.code));
}

/** Puts the page on the screen: as the first code in this tab, or in the place of an older one. */
export async function takeTheScreen(show: () => () => void): Promise<void> {
  const before = predecessor();
  if (before) {
    shown = before.version;
    await before.pause();
    // An even newer one came while this one was waiting.
    if (predecessor() !== before) return;
    Reflect.deleteProperty(globalThis, PLACE);
  }
  const comeBack = before && rememberScreen();
  before?.leave();
  leave = show();
  comeBack?.();
}

/** Whether the code in this tab replaces an older one that still shows the page. */
export const isSuccessor = (): boolean => shown !== null;

const FIELDS = "input, textarea, select, [contenteditable]";

function isPaused(): boolean {
  if (hasUnsavedInput()) return false;
  if (document.querySelector('dialog[open], [role="dialog"]')) return false;
  const field = document.activeElement?.closest(FIELDS);
  if (field && (field as HTMLInputElement).value !== "") return false;
  return window.getSelection()?.isCollapsed !== false;
}

async function untilPaused(): Promise<void> {
  while (!isPaused()) {
    await new Promise((resolve) => setTimeout(resolve, LOOK_AGAIN_MS));
  }
}

/** Keeps what the page itself knows and no code does: where it is scrolled to, and what is open. */
function rememberScreen(): () => void {
  const root = document.getElementById("root");
  const all = [...(root?.querySelectorAll("*") ?? [])];
  const kept = all.flatMap((el) => {
    const isOpen = el instanceof HTMLDetailsElement && el.open;
    return el.scrollTop > 0 || el.scrollLeft > 0 || isOpen
      ? [{ way: wayTo(el), top: el.scrollTop, left: el.scrollLeft, isOpen }]
      : [];
  });
  return () => {
    for (const { way, top, left, isOpen } of kept) {
      const el = root && follow(root, way);
      if (!el) continue;
      if (isOpen && el instanceof HTMLDetailsElement) el.open = true;
      el.scrollTop = top;
      el.scrollLeft = left;
    }
  };
}

/** The place of an element below the root, as a number for each level. */
function wayTo(el: Element): readonly number[] {
  const way: number[] = [];
  for (let at = el; at.id !== "root" && at.parentElement; at = at.parentElement)
    way.unshift([...at.parentElement.children].indexOf(at));
  return way;
}

const follow = (root: Element, way: readonly number[]): Element | undefined =>
  way.reduce<Element | undefined>((el, n) => el?.children[n], root);
