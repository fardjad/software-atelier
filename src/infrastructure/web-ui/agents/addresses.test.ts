import { describe, expect, test } from "bun:test";
import { findAddresses, splitAtAddresses } from "./addresses.ts";

const COLUMNS = 40;

/** What a click opens, for each row that has an address. */
function open(rows: readonly string[]): Record<number, readonly string[]> {
  const padded = rows.map((r) => r.padEnd(COLUMNS));
  return Object.fromEntries(
    padded.flatMap((row, y) => {
      const parts = findAddresses((n) => padded[n], y, COLUMNS);
      return parts.length > 0
        ? [[y, parts.map((p) => `${row.slice(p.from, p.to)} > ${p.address}`)]]
        : [];
    }),
  );
}

describe("addresses on the screen", () => {
  test("finds them in text, without the punctuation around them", () => {
    expect(
      open([" See http://localhost:4173/a, or “https://b.dev/x”."]),
    ).toEqual({
      0: [
        "http://localhost:4173/a > http://localhost:4173/a",
        "https://b.dev/x > https://b.dev/x",
      ],
    });
  });

  test("joins the rows of a long one", () => {
    const whole =
      "https://example.com/a/very/long/paths.html/that/needs/two/rows?q=1";
    expect(whole.slice(0, 38)).toEndWith("paths.");
    const rows = [whole.slice(0, 38), whole.slice(38, 76)];
    expect(
      open([" Listening on", ...rows.map((r) => ` ${r}`), " now"]),
    ).toEqual({
      1: [`${rows[0]} > ${whole}`],
      2: [`${rows[1]} > ${whole}`],
    });
  });

  test("joins them in a list, after a quote, and over many rows", () => {
    const whole = `https://example.com/${"part/".repeat(20)}end`;
    const quoted = `“${whole}”`;
    const rows = quoted.match(/.{1,36}/g) ?? [];
    const result = open([" - item", ...rows.map((r) => `   ${r}`)]);
    expect(Object.keys(result)).toHaveLength(rows.length);
    for (const parts of Object.values(result)) {
      expect(parts).toHaveLength(1);
      expect(parts[0]).toEndWith(` > ${whole}`);
    }
  });

  test("joins them in a table", () => {
    expect(
      open([
        " │ A │ https://example.com/lo │ x      │",
        " │   │ ng/address             │ y      │",
      ]),
    ).toEqual({
      0: ["https://example.com/lo > https://example.com/long/address"],
      1: ["ng/address > https://example.com/long/address"],
    });
  });

  test("does not join what only stands below", () => {
    expect(open([" https://example.com/short", " next"])).toEqual({
      0: ["https://example.com/short > https://example.com/short"],
    });
    const full = "https://example.com/exactly/one/row/xyz";
    expect(open([full, full])).toEqual({
      0: [`${full} > ${full}`],
      1: [`${full} > ${full}`],
    });
    // It does not start at the left edge, so Pi did not break it.
    expect(open([" at https://example.com/ends/at/the/end", " next"])).toEqual({
      0: [
        "https://example.com/ends/at/the/end > https://example.com/ends/at/the/end",
      ],
    });
  });
});

test("text is cut at its addresses, without the punctuation of the sentence", () => {
  expect(
    splitAtAddresses("See https://a.nl/b?c=1. Or (http://d.nl), not e.nl"),
  ).toEqual([
    "See ",
    "https://a.nl/b?c=1",
    ". Or (",
    "http://d.nl",
    "), not e.nl",
  ]);
  expect(splitAtAddresses("javascript:alert(1)")).toEqual([
    "javascript:alert(1)",
  ]);
});
