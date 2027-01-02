/**
 * How a shortcut reads on this system: `shortcut("Shift", "A")` is ⌘⇧A on a Mac, and Ctrl+Shift+A
 * elsewhere. The main key of a shortcut is Cmd on a Mac and Ctrl elsewhere, so it is not named.
 */
export function shortcut(...keys: string[]): string {
  return shortcutOn(navigator.platform, ...keys);
}

const MAC_SIGNS: Record<string, string> = { Shift: "⇧", Enter: "↵" };

export function shortcutOn(platform: string, ...keys: string[]): string {
  // An iPad with a keyboard has the keys of a Mac.
  return /^(Mac|iP)/.test(platform)
    ? `⌘${keys.map((key) => MAC_SIGNS[key] ?? key).join("")}`
    : ["Ctrl", ...keys].join("+");
}
