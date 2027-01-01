import { afterEach, expect, test } from "bun:test";
import { runOperation } from "./run-operation.ts";

const plainFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = plainFetch;
});

test("an operation that changed nothing fails with its reasons", async () => {
  const conflicts = [{ reason: "It has no measure." }];
  globalThis.fetch = (async () =>
    Response.json({ ok: false, conflicts }, { status: 409 })) as never;
  await expect(runOperation("update-impact", {})).rejects.toThrow(
    "It has no measure.",
  );
});
