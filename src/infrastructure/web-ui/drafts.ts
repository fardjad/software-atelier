import { useCallback, useEffect, useReducer, useRef } from "react";
import { getShownInitiative } from "./shown-initiative.ts";

const PREFIX = "atelier-draft:";

function read<T>(key: string, empty: T): T {
  try {
    const raw = window.sessionStorage.getItem(key);
    return raw === null ? empty : (JSON.parse(raw) as T);
  } catch {
    return empty;
  }
}

function write<T>(key: string, value: T, empty: T): void {
  try {
    const raw = JSON.stringify(value);
    if (raw === JSON.stringify(empty)) window.sessionStorage.removeItem(key);
    else window.sessionStorage.setItem(key, raw);
  } catch {
    // Storage can be blocked or full. The text then lives only as long as the page.
  }
}

/** Keeps the text of an initiative that has another id than before. Both are local names. */
export function renameDrafts(before: string, after: string): void {
  try {
    const { sessionStorage } = window;
    const old = `${PREFIX}${before}:`;
    for (const key of Object.keys(sessionStorage)) {
      if (!key.startsWith(old)) continue;
      const text = sessionStorage.getItem(key) ?? "";
      sessionStorage.setItem(
        `${PREFIX}${after}:${key.slice(old.length)}`,
        text,
      );
      sessionStorage.removeItem(key);
    }
  } catch {
    // See `write`.
  }
}

/**
 * Like `useState`, for text the user has not sent or saved yet. It survives a reload and moving
 * to another page, and it belongs to one tab and one initiative. Set it back to `empty` to
 * discard it.
 */
export function useDraft<T>(
  id: string,
  empty: T,
): [T, (next: T | ((current: T) => T)) => void] {
  const key = `${PREFIX}${getShownInitiative() ?? ""}:${id}`;
  const latest = useRef<{ readonly key: string; readonly value: T } | null>(
    null,
  );
  const emptyRef = useRef(empty);
  const [, render] = useReducer((n: number) => n + 1, 0);
  if (latest.current?.key !== key) {
    latest.current = { key, value: read(key, empty) };
  }

  const set = useCallback(
    (next: T | ((current: T) => T)) => {
      // A slow request can finish after the user moved on to another draft.
      const shown = latest.current?.key === key ? latest.current : null;
      const current = shown ? shown.value : read(key, emptyRef.current);
      const value =
        typeof next === "function" ? (next as (c: T) => T)(current) : next;
      write(key, value, emptyRef.current);
      if (!shown) return;
      latest.current = { key, value };
      render();
    },
    [key],
  );
  return [latest.current.value, set];
}

let unsavedInputs = 0;

/** Whether somebody typed something that would be lost now. */
export const hasUnsavedInput = (): boolean => unsavedInputs > 0;

/** Lets the browser ask before it leaves the page with input that cannot be kept as a draft. */
export function useWarnBeforeLeaving(unsaved: boolean): void {
  useEffect(() => {
    if (!unsaved) return;
    unsavedInputs++;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => {
      unsavedInputs--;
      window.removeEventListener("beforeunload", warn);
    };
  }, [unsaved]);
}
