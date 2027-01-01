/** The screens of the view, from the pyramid down to one test. */
import { afterEach, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { SidebarViewRenderProps } from "../../../../../client.ts";
import { testsSchema } from "../../../model/tests/index.ts";
import { testsView } from "./tests-view.tsx";

const plainWindow = Reflect.get(globalThis, "window");
afterEach(() => {
  Reflect.set(globalThis, "window", plainWindow);
});

function show(hash: string, input: object | null): string {
  Reflect.set(globalThis, "window", { location: { hash } });
  const records = input ? [{ data: testsSchema.parse(input) }] : [];
  return renderToStaticMarkup(
    createElement(testsView.render, {
      records,
    } as unknown as SidebarViewRenderProps),
  );
}

const linksIn = (html: string): readonly string[] =>
  [...html.matchAll(/href="[^"]*\/views\/tests(#[^"]+)"/g)].map(
    ([, hash = ""]) => hash,
  );

const TESTS = {
  groups: [
    {
      file: "test/rights of 50%.test.ts",
      title: "Who may pay",
      piece: "Payments & more",
      layer: "component",
      tests: [{ name: "a guest pays nothing", ms: 3 }],
    },
  ],
  pieces: [{ name: "Payments & more", total: 10, covered: 9, lowest: 2 }],
  gaps: [{ title: "Refunds", risk: "Nobody tests a refund." }],
};

test("each link leads one level down, to what it names", () => {
  const overview = show("", TESTS);
  expect(overview).not.toContain("a guest pays nothing");
  const layer = linksIn(overview).find((l) => l === "#layer-component") ?? "";
  const piece = linksIn(overview).find((l) => l.startsWith("#piece-")) ?? "";
  const gaps = linksIn(overview).find((l) => l === "#look-gap") ?? "";
  expect(show(gaps, TESTS)).toContain("Nobody tests a refund.");
  expect(show(piece, TESTS)).toContain("Payments &amp; more</h2>");
  const files = linksIn(show(layer, TESTS));
  expect(new Set(files).size).toBe(1);
  const file = show(files[0] ?? "", TESTS);
  expect(file).toContain("Who may pay</h2>");
  expect(file).toContain("a guest pays nothing");
  expect(file).toContain("Nobody wrote it down.");
});

test("a layer names the files that take half of its time", () => {
  const file = (name: string, ms: number) => ({
    file: `${name}.test.ts`,
    layer: "component",
    tests: [{ name: "works", ms }],
  });
  const groups = [file("quick", 10), file("heavy", 70), file("other", 20)];
  const [, half = ""] = show("#layer-component", { groups }).split(
    "Where half of the time goes",
  );
  const [section = ""] = half.split("</section>");
  expect(section).toContain("This file has 33% of the tests.");
  expect(linksIn(section)).toEqual(["#file-heavy.test.ts"]);
  expect(section).toContain("1 test · 70 ms · 70%");
});

test("the pyramid has the shape that the tests have", () => {
  const file = (layer: string, tests: number) => ({
    file: `${layer}.test.ts`,
    layer,
    tests: Array.from({ length: tests }, (_, i) => ({ name: `${i}`, ms: 1 })),
  });
  const html = show("", {
    groups: [
      file("e2e", 50),
      file("component", 150),
      file("contract", 50),
      file("unit", 100),
    ],
  });
  const bars = [
    ...html.matchAll(/<rect x="([^"]+)" y="[^"]+" width="([^"]+)"/g),
  ].map(([, x, width]) => ({ x: Number(x), width: Number(width) }));
  const [e2e, component, contract, unit] = bars;
  if (!e2e || !component || !contract || !unit) throw new Error("No bars");
  expect(bars).toHaveLength(4);
  // Two layers of one height share a row, and every row has the same middle.
  expect(contract.x).toBe(component.x + component.width);
  const middleOf = (x: number, width: number) => x + width / 2;
  const row = component.width + contract.width;
  expect(e2e.width / row).toBeCloseTo(50 / 200);
  expect(unit.width / row).toBeCloseTo(100 / 200);
  expect(middleOf(unit.x, unit.width)).toBeCloseTo(middleOf(component.x, row));
});

test("an address that leads nowhere shows the pyramid, and no tests say how to start", () => {
  for (const hash of ["#file-gone.ts", "#layer-toString", "#piece-%"]) {
    expect(show(hash, TESTS)).toContain("What each layer costs");
  }
  expect(show("", null)).toContain("import-tests");
});
