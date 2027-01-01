import { describe, expect, test } from "bun:test";
import { codeOfTest, isTestFile } from "./code.ts";
import { findingsOf, halfOfTime, pyramidOf } from "./pyramid.ts";
import { testsSchema } from "./schemas.ts";

const passed = (...times: readonly number[]) =>
  times.map((ms, i) => ({ name: `test ${i + 1}`, ms }));

const kindsIn = (input: object) =>
  findingsOf(testsSchema.parse(input)).map(({ kind, about }) => [kind, about]);

describe("the test pyramid", () => {
  test("says what a layer costs, and lists one without tests too", () => {
    const layers = pyramidOf(
      testsSchema.parse({
        groups: [
          { file: "a.test.ts", layer: "component", tests: passed(1, 2, 90) },
          {
            file: "b.test.ts",
            layer: "component",
            uses: ["disk"],
            tests: passed(3),
          },
        ],
        layers: [{ layer: "component", covered: 40, onlyHere: 7 }],
      }),
    );
    expect(layers).toHaveLength(8);
    expect(layers.find((l) => l.layer === "component")).toMatchObject({
      tests: 4,
      files: 2,
      ms: 96,
      typicalMs: 2,
      isolated: 3,
      uses: { disk: 1 },
      onlyHere: 7,
    });
    expect(layers.find((l) => l.layer === "smoke")?.tests).toBe(0);
  });

  test("asks for a reason above the lowest layer, and never for a number of tests", () => {
    const tests = passed(1);
    expect(
      kindsIn({
        groups: [
          { file: "unit", layer: "unit", tests },
          { file: "high", layer: "e2e", tests },
          { file: "why", layer: "e2e", reason: "Only a browser can", tests },
          { file: "new", tests },
        ],
      }),
    ).toEqual([
      ["unplaced", "new"],
      ["no-reason", "high"],
    ]);
  });

  test("notices tests that do not get what their layer is for", () => {
    expect(
      kindsIn({
        groups: [
          { file: "disk", layer: "unit", uses: ["disk"], tests: passed(1) },
          {
            file: "whole",
            layer: "acceptance",
            reason: "All of it",
            lower: { layer: "component", how: "Play the browser" },
            tests: passed(20),
          },
        ],
      }),
    ).toEqual([
      ["could-be-lower", "whole"],
      ["uses-outside", "disk"],
    ]);
  });

  test("names the fewest files that take half of the time", () => {
    const named = (...times: readonly number[]) => {
      const { groups } = testsSchema.parse({
        groups: times.map((ms) => ({ file: `${ms}`, tests: passed(ms) })),
      });
      return halfOfTime(groups).map(({ group }) => group.file);
    };
    expect(named(10, 60, 30)).toEqual(["60"]);
    expect(named(20, 40, 10, 30)).toEqual(["40", "30"]);
    expect(named(0, 0)).toEqual([]);
  });

  test("wants each thing that tests play compared with the real one", () => {
    const groups = [{ file: "real.ts", layer: "unit", tests: passed(1) }];
    const played = [
      { name: "disk", comparedBy: "real.ts" },
      { name: "network", comparedBy: "gone.ts" },
      { name: "clock", notNeeded: "It only counts" },
      { name: "models" },
    ];
    expect(kindsIn({ groups, played })).toEqual([
      ["not-compared", "network"],
      ["not-compared", "models"],
    ]);
  });
});

describe("the code of a test", () => {
  const text = `import x;

describe("a", () => {
  test("first", () => {
    one();

    two();
  });
  test.each([
    [1],
  ])("adds %i", (n) => {
    add(n);
  });
  test(
    "second",
    () => {},
  );
});

def test_third():
    assert x

other()`;

  test.each([
    ["a > first", 4, 'test("first", () => {\n  one();\n\n  two();\n});'],
    // The file changed after the run, so the line is not right any more.
    ["a > first", 9, 'test("first", () => {\n  one();\n\n  two();\n});'],
    [
      "a > adds 1",
      9,
      'test.each([\n  [1],\n])("adds %i", (n) => {\n  add(n);\n});',
    ],
    ["a > second", 14, 'test(\n  "second",\n  () => {},\n);'],
    ["test_third", 20, "def test_third():\n    assert x"],
  ])("%s", (name, line, code) => {
    expect(codeOfTest(text, { name, line })?.code).toBe(code);
  });

  test("is only shown from a file of tests", () => {
    const files = ["test/a.ts", "src/a.test.ts", "x/FooTest.java", "a_test.go"];
    expect(files.filter(isTestFile)).toEqual(files);
    expect(["src/latest.ts", "config/keys.json"].filter(isTestFile)).toEqual(
      [],
    );
  });
});
