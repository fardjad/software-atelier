import { expect, test } from "bun:test";
import { readSharedSettings } from "./role-settings.ts";

test("a shared setting that is not valid counts as not set", () => {
  expect(readSharedSettings({ maxContextTokens: 180_000 })).toEqual({
    maxContextTokens: 180_000,
  });
  expect(readSharedSettings({ maxContextTokens: 0 })).toEqual({});
});
