import { expect, test } from "bun:test";
import { findQuote } from "./quote-match.ts";

/** The text that a quote means, or null. */
function found(text: string, selection: Parameters<typeof findQuote>[1]) {
  const range = findQuote(text, selection);
  return range && text.slice(range.start, range.end);
}

test("a quote is found across line breaks", () => {
  expect(
    found("Agents ask\n  the user first.", { quote: "ask the user" }),
  ).toBe("ask\n  the user");
});

test("the text around a quote decides which of two places it means", () => {
  const text = "The page is open. The task is open. The end.";
  const range = findQuote(text, {
    quote: "is open",
    prefix: "The task",
    suffix: ". The end.",
  });
  expect(range?.start).toBe(text.lastIndexOf("is open"));
});

test("a rewritten quote is found by the text around it", () => {
  const selection = {
    quote: "after thirty minutes",
    prefix: "A claim ends",
    suffix: ", unless the agent",
  };
  expect(
    found(
      "A claim ends after 45 minutes, unless the agent renews it.",
      selection,
    ),
  ).toBe("after 45 minutes");
  expect(found("Something else entirely.", selection)).toBeNull();
});
