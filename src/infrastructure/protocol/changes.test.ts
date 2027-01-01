import { expect, test } from "bun:test";
import { applyChange, changeBetween, keepSame } from "./changes.ts";

const a = { id: "a", tags: ["x"] };
const b = { id: "b", tags: ["y"] };

test.each([
  ["a value", 1, 2],
  ["a field that is new, changed, or gone", { a: 1, b: 2 }, { b: 3, c: null }],
  ["another kind of value", { a: [1] }, { a: { b: 1 } }],
  ["an item in front of others", [a, b], [{ id: "c" }, a, b]],
  ["items in another order", [a, b], [b, a]],
  ["an item that is gone", [a, b], [b]],
  ["an item that changed", [a, b], [a, { ...b, tags: ["y", "z"] }]],
  ["a list without ids that grows in the middle", [1, 2, 3], [1, 9, 9, 2, 3]],
  ["a list without ids that shrinks", [1, 1, 2, 1], [1, 1]],
  ["a list that gets empty", [1], []],
  ["items with the same id", [a, a], [a, b, a]],
])("says what changed: %s", (_, before, after) => {
  const change = changeBetween(before, after);
  expect(change).not.toBeNull();
  // It travels as JSON.
  const sent = JSON.parse(JSON.stringify(change));
  expect(applyChange(before, sent)).toEqual(after);
});

test("says only what is different in a long list", () => {
  const records = Array.from({ length: 500 }, (_, i) => ({
    id: `r${i}`,
    n: 0,
  }));
  const after = records.map((r) => (r.id === "r250" ? { ...r, n: 1 } : r));
  expect(changeBetween({ records }, { records: after })).toEqual({
    in: {
      records: {
        list: [
          { from: 0, count: 250 },
          { from: 250, change: { in: { n: { to: 1 } } } },
          { from: 251, count: 249 },
        ],
      },
    },
  });
});

test("keeps what did not change as the same object, also if it moved", () => {
  const before = { pages: [a, b], drift: { nodes: [1] } };
  expect(keepSame(before, structuredClone(before))).toBe(before);
  const after = keepSame(before, {
    pages: [{ id: "c", tags: [] }, structuredClone(a), { id: "b", tags: [] }],
    drift: { nodes: [1] },
  });
  expect(after.pages[1]).toBe(a);
  expect(after.pages[2]).toEqual({ id: "b", tags: [] });
  expect(after.drift).toBe(before.drift);
});
