import { asksWhoYouAre } from "../access/session.ts";
import { replaceExtensions } from "./block-registry.ts";

const PATH = "/assets/extensions.js";

let styles: HTMLStyleElement | undefined;

/**
 * Loads the browser code of the extensions, which only somebody who is signed in gets. It can run
 * again later, and then replaces what it loaded before.
 */
export async function loadExtensions(
  address = document.body?.dataset?.extensionsUrl,
): Promise<void> {
  if (!address) return;
  // Relative to the page, because `import` alone would look next to this file.
  const url = new URL(address, document.baseURI).href;
  if (!asksWhoYouAre()) {
    await replaceExtensions(() => import(url));
    return;
  }
  // `import` and a link to styles cannot send the key.
  const [code, css] = await Promise.all([
    readText(url),
    readText(url.replace(/\.js$/, ".css")),
  ]);
  const script = URL.createObjectURL(
    new Blob([code], { type: "text/javascript" }),
  );
  try {
    await replaceExtensions(() => import(script));
  } finally {
    URL.revokeObjectURL(script);
  }
  if (!styles) {
    styles = document.createElement("style");
    document.head.append(styles);
  }
  styles.textContent = css;
}

/** Also finds the first extension, which the page did not know when it was loaded. */
export const reloadExtensions = (): Promise<void> => loadExtensions(PATH);

async function readText(url: string): Promise<string> {
  const answer = await fetch(url, { cache: "no-store" });
  // An extension can have no styles, and the last one can be gone.
  return answer.ok ? answer.text() : "";
}
