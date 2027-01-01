import { expect, test } from "bun:test";
import { initiativeIdFrom, initiativeIdProblem } from "./initiative-names.ts";

test("the id of an initiative comes from its title", () => {
  expect(initiativeIdFrom("Payment API")).toBe("payment-api");
  expect(initiativeIdFrom("  Überprüfung: Café & Co.! ")).toBe(
    "uberprufung-cafe-co",
  );
  for (const title of ["支払い", "!!!", ""]) {
    expect(initiativeIdFrom(title)).toBe("initiative");
  }
});

test("the id from a long title ends after a whole word, and is valid", () => {
  const id = initiativeIdFrom(`${"a".repeat(49)} ${"b".repeat(20)}`);
  expect(id).toBe("a".repeat(49));
  expect(initiativeIdProblem(id)).toBeNull();
});

test("the id of an initiative has one form", () => {
  for (const id of ["Api", "a--b", "-a", "a-", "a_b", "../a", "", "a b"]) {
    expect(initiativeIdProblem(id)).toContain("cannot be an id");
  }
  expect(initiativeIdProblem("a".repeat(51))).toContain("too long");
});
