export const INITIATIVE_HEADER = "X-Atelier-Initiative";

const STORAGE_KEY = "atelier-shown-initiative";

/**
 * The initiative this tab shows, as its local name, because another one can have the same id after
 * the branch changed. A tab keeps it until the user switches in that tab, so another
 * tab or an agent that opens a different initiative cannot take unsaved text away.
 */
let shown: string | null = null;
const listeners = new Set<() => void>();

try {
  shown = globalThis.sessionStorage?.getItem(STORAGE_KEY) ?? null;
} catch {
  // Storage can be blocked. The tab then follows the open initiative after a reload.
}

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
 * Adds the shown initiative to every request to this server. It wraps `fetch` because Playbooks
 * and extensions send their own requests, which must reach the same initiative.
 */
export function nameInitiativeInRequests(): void {
  const send = globalThis.fetch;
  const named = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(
      input instanceof Request ? input.url : input,
      window.location.href,
    );
    const isApi =
      url.origin === window.location.origin && url.pathname.startsWith("/api/");
    if (!shown || !isApi) return send(input, init);
    const headers = new Headers(
      init?.headers ?? (input instanceof Request ? input.headers : undefined),
    );
    headers.set(INITIATIVE_HEADER, shown);
    return send(input, { ...init, headers });
  };
  globalThis.fetch = Object.assign(named, send);
}
