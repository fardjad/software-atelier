import { expect, test } from "bun:test";
import { shortcutOn } from "./shortcut.ts";

test("a shortcut names the keys that the keyboard of the system has", () => {
  for (const platform of ["Win32", "Linux x86_64"]) {
    expect(shortcutOn(platform, "K")).toBe("Ctrl+K");
    expect(shortcutOn(platform, "Shift", "A")).toBe("Ctrl+Shift+A");
    expect(shortcutOn(platform, "Enter")).toBe("Ctrl+Enter");
  }
  for (const platform of ["MacIntel", "iPad"]) {
    expect(shortcutOn(platform, "K")).toBe("⌘K");
    expect(shortcutOn(platform, "Shift", "A")).toBe("⌘⇧A");
    expect(shortcutOn(platform, "Enter")).toBe("⌘↵");
  }
});
