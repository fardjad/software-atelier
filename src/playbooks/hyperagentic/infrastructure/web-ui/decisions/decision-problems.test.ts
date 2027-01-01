import { expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ClientSnapshot } from "../../../../../client.ts";
import type { Decision } from "../../../model/decisions/index.ts";
import { DecisionProblems } from "./decision-problems.tsx";

const snapshot = {
  pages: ["slow", "loud"].map((slug) => ({
    slug,
    title: `The ${slug} page`,
  })),
  iterations: [],
} as unknown as ClientSnapshot;

const show = (decision: object) =>
  renderToStaticMarkup(
    createElement(DecisionProblems, {
      snapshot,
      decision: decision as Decision,
    }),
  );

test("the card says that a decision ends chains before the user accepts it", () => {
  const noWork = { problems: ["slow", "loud"], noWork: true };
  const proposed = show({ ...noWork, status: "proposed" });
  expect(proposed).toContain("The slow page");
  expect(proposed).toContain("The loud page");
  expect(proposed).toContain(
    "If you accept this, it ends the chains of these problems.",
  );
  expect(show({ ...noWork, status: "accepted" })).toContain(
    "This ended the chains of these problems without work.",
  );
  const link = show({ problems: ["slow"], status: "proposed" });
  expect(link).toContain("The slow page");
  expect(link).not.toContain("If you accept this");
  expect(show({ status: "proposed" })).toBe("");
});
