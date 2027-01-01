/** What the measures of a page say to somebody who cannot change them. */
import { expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { BlockRenderProps } from "../../../../../client.ts";
import { type Goal, resultFor } from "../../../model/impact/index.ts";
import { MeasuresBlock } from "./measures-block.tsx";

const goal = (value: number): Goal => ({
  ...{ kind: "number", compare: "at-most" },
  ...{ value, unit: "KB" },
});
const result = (value: number, day: string, asked = goal(10)) =>
  resultFor(
    { name: "Size", goal: asked },
    { value, unit: "KB", evidence: `Seen on ${day}` },
    `2027-01-${day}T12:00:00.000Z`,
  );

const PAGES = [
  { slug: "slow", phase: "discover", pageType: "problem-brief" },
  { slug: "calm", phase: "impact", pageType: "impact", dependsOn: ["slow"] },
].map((page) => ({ ...page, title: page.slug, body: "Text" }));

function textOf(measure: object, steps: readonly object[] = []): string {
  const data = { page: "calm", name: "Size", goal: goal(10), ...measure };
  const html = renderToStaticMarkup(
    createElement(MeasuresBlock, {
      page: PAGES[1],
      snapshot: {
        ...{ pages: PAGES, signals: [], iterations: [], templates: [] },
        drift: { nodes: [] },
        records: {
          measures: [{ id: "size", collection: "measures", data }],
          plan: [{ id: "default", collection: "plan", data: { steps } }],
        },
      },
    } as unknown as BlockRenderProps),
  );
  expect(html).not.toContain("<button");
  return html.replaceAll(/<[^>]+>/g, " ").replaceAll(/\s+/g, " ");
}

test("a result from before the work is there, and does not count", () => {
  const step = {
    ...{ id: "s", title: "S", status: "done", carriesOut: ["slow"] },
    completedAt: "2027-01-10T12:00:00.000Z",
  };
  const before = textOf({ results: [result(4, "09")] }, [step]);
  expect(before).toContain("0 of 1 met");
  expect(before).toContain("Not measured");
  expect(before).toContain("Results that do not count (1)");
  expect(before).toContain("9 January 2027");
  const after = textOf({ results: [result(4, "09"), result(3, "11")] }, [step]);
  expect(after).toContain("1 of 1 met");
  expect(after).toContain("Other results (1)");
});

test("an earlier result says which goal it was for, if that changed", () => {
  const text = textOf({
    results: [result(15, "09", goal(20)), result(12, "10")],
  });
  expect(text).toContain("Goal: At most 10 KB");
  expect(text).toContain("Not met");
  expect(text).toContain("The goal was: At most 20 KB");
});

test("a failed try says when and why, next to the last result", () => {
  const lastTry = { at: "2027-01-12T12:00:00.000Z", reason: "No log" };
  const text = textOf({ results: [result(3, "11")], lastTry });
  expect(text).toContain("on 12 January 2027 found no result: No log");
  expect(text).toContain("3 KB");
});
