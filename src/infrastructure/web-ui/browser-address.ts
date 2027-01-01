/**
 * Reads and changes the address in the browser. A published export has only one file, and can be in
 * a subfolder of a website, so its addresses are in the query: `?route=/initiatives/…`.
 */

import {
  type Address,
  formatAddress,
  type NavigationState,
  parseAddress,
} from "../shared/navigation.ts";
import { isStaticReadOnlyMode } from "./api.ts";
import { getShownId } from "./shown-initiative.ts";

const ROUTE = "route";

/** The address of something in the initiative that this tab shows, such as `/agents`. */
export const addressInInitiative = (path = ""): string =>
  `/initiatives/${encodeURIComponent(getShownId() ?? "")}${path}`;

/** What a link needs in `href` to open an address of Atelier. */
export function hrefOf(address: string): string {
  if (!isStaticReadOnlyMode()) return address;
  const [path = "", hash] = address.split("#");
  // The parts are encoded already, and the query is decoded once more.
  const route = path.replaceAll("%", "%25");
  return `?${ROUTE}=${route}${hash === undefined ? "" : `#${hash}`}`;
}

export function currentAddress(): Address | null {
  const { pathname, search, hash } = window.location;
  const route = isStaticReadOnlyMode()
    ? (new URLSearchParams(search).get(ROUTE) ?? "/")
    : pathname;
  return parseAddress(route, hash);
}

/** Without the anchor, for example to save it with a comment. */
export function currentPath(): string {
  const address = currentAddress();
  if (!address) return window.location.pathname;
  const { anchor: _, ...view } = address;
  return address.initiative || address.view.kind === "docs"
    ? formatAddress(view, address.initiative ?? "")
    : "/";
}

/** The address of a part of the view that is shown now. */
export const addressHere = (anchor: string): string =>
  `${currentPath()}#${encodeURIComponent(anchor)}`;

/** Changes the address, and nothing else. */
export function writeAddress(
  state: NavigationState,
  initiative: string,
  how: "push" | "replace" = "push",
): void {
  const href = hrefOf(formatAddress(state, initiative));
  const { pathname, search, hash } = window.location;
  const now = isStaticReadOnlyMode()
    ? `${search}${hash}`
    : `${pathname}${hash}`;
  if (now === href) return;
  if (how === "push") window.history.pushState({}, "", href);
  else window.history.replaceState({}, "", href);
}

/** Opens an address of Atelier in this tab, like the back button does. */
export function openAddress(address: string): void {
  window.history.pushState({}, "", hrefOf(address));
  window.dispatchEvent(new PopStateEvent("popstate"));
}

/** The address of a link such as `page:goals`. It also finds a page that is in an iteration. */
export function addressOfPageLink(href: string | undefined): string | null {
  const slug = href?.match(/^#?page:([a-zA-Z0-9._-]+)$/)?.[1];
  return slug ? addressInInitiative(`/pages/${slug}`) : null;
}

/** Null if a link in a text leads somewhere else. */
export function inAtelier(href: string | undefined): string | null {
  if (!href?.startsWith("/") || href.startsWith("//")) return null;
  const [path = "", hash] = href.split("#");
  return parseAddress(path, hash ? `#${hash}` : "") ? href : null;
}
