import { useSyncExternalStore } from "react";

const PREFERS_DARK = "(prefers-color-scheme: dark)";

function isDark(): boolean {
  const { theme } = document.documentElement.dataset;
  if (theme === "dark" || theme === "light") return theme === "dark";
  return window.matchMedia?.(PREFERS_DARK).matches ?? false;
}

function onThemeChange(listener: () => void): () => void {
  const chosen = new MutationObserver(listener);
  chosen.observe(document.documentElement, { attributeFilter: ["data-theme"] });
  const preferred = window.matchMedia?.(PREFERS_DARK);
  preferred?.addEventListener("change", listener);
  return () => {
    chosen.disconnect();
    preferred?.removeEventListener("change", listener);
  };
}

/** Whether the colors are dark now, for what CSS cannot color. */
export const useIsDark = (): boolean =>
  useSyncExternalStore(onThemeChange, isDark, () => false);
