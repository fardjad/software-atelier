import { idInLocalName } from "../../../model/index.ts";

const STORAGE_KEY = "atelier-shown-initiative";

/**
 * The initiative this tab shows, as its local name, because another one can have the same id after
 * the branch changed. It is an id until the first answer of the server. The address decides which
 * one it is. For an address without an initiative, such as `/docs`, the tab keeps the last one, so
 * another tab or an agent that opens a different one cannot take unsaved text away.
 */
let shown: string | null = null;
const listeners = new Set<() => void>();

try {
  shown = globalThis.sessionStorage?.getItem(STORAGE_KEY) ?? null;
} catch {
  // Storage can be blocked. The tab then follows the open initiative after a reload.
}

/**
 * Shows the initiative that an address names. The tab may know it by its local name already, which
 * also says which one it is if two branches have an initiative with this id.
 */
export function showNamedInitiative(id: string): void {
  if (shown === null || (idInLocalName(shown) ?? shown) !== id) {
    setShownInitiative(id);
  }
}

/** The id of the initiative that the tab shows, for its address. */
export const getShownId = (): string | null =>
  shown && (idInLocalName(shown) ?? shown);

export function getShownInitiative(): string | null {
  return shown;
}

/** Calls `listener` after the tab switched to another initiative. Returns how to stop. */
export function onShownInitiativeChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setShownInitiative(name: string | null): void {
  if (shown === name) return;
  shown = name;
  for (const listener of listeners) listener();
  try {
    if (name) globalThis.sessionStorage?.setItem(STORAGE_KEY, name);
    else globalThis.sessionStorage?.removeItem(STORAGE_KEY);
  } catch {
    // See above.
  }
}

/**
 * The address of something in the initiative that this tab shows, such as `/pages`. Without a
 * path, it is the one of the initiative itself.
 */
export const initiativeUrl = (path = ""): string =>
  `/api/initiatives/${encodeURIComponent(shown ?? "")}${path}`;
