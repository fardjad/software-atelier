import { expect, test } from "bun:test";
import { setShownInitiative } from "./shown-initiative.ts";

test("a tab keeps its initiative after a reload", async () => {
  const stored = new Map<string, string>();
  const before = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => stored.set(key, value),
      removeItem: (key: string) => stored.delete(key),
    },
  });
  try {
    setShownInitiative("first-20260601T000000000Z");
    // A reload runs the code again, and only the storage of the tab stays.
    const { href } = new URL("./shown-initiative.ts", import.meta.url);
    const again: typeof import("./shown-initiative.ts") = await import(
      `${href}?after-reload`
    );
    expect(again.getShownInitiative()).toBe("first-20260601T000000000Z");
    expect(again.getShownId()).toBe("first");
  } finally {
    setShownInitiative(null);
    Reflect.deleteProperty(globalThis, "sessionStorage");
    if (before) Object.defineProperty(globalThis, "sessionStorage", before);
  }
});
