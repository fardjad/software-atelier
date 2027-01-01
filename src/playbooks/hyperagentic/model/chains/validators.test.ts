import { expect, test } from "bun:test";
import type { Iteration, Page } from "../../../../model/index.ts";
import { validateChainLinks } from "./validators.ts";

/** The warnings about these records, in an initiative with only the page `slow`. */
function warnings(
  records: Readonly<Record<string, Readonly<Record<string, object>>>>,
  iterations: readonly Iteration[] = [],
) {
  return validateChainLinks({
    pages: [{ slug: "slow" } as Page],
    iterations,
    records: Object.fromEntries(
      Object.entries(records).map(([collection, list]) => [
        collection,
        Object.entries(list).map(([id, data]) => ({
          ...{ id, collection, updatedAt: "" },
          data: { id, ...data },
        })),
      ]),
    ),
  } as unknown as Parameters<typeof validateChainLinks>[0]).map((i) => [
    i.code,
    i.location,
  ]);
}

const LINKS = {
  plan: {
    default: {
      steps: [
        { id: "a", title: "A", carriesOut: ["slow", "gone"] },
        // A review can leave its pages out.
        { id: "r", title: "R" },
      ],
    },
  },
  decisions: { "dec-one": { problems: ["slow", "gone"] } },
  chains: { "chain-gone": { problem: "gone" } },
};

test("warns about links to a page that does not exist", () => {
  expect(warnings(LINKS)).toEqual([
    ["chain-missing-page", "record:plan:default:a"],
    ["chain-missing-page", "record:decisions:dec-one"],
    ["chain-missing-page", "record:chains:chain-gone"],
  ]);
});

test("does not warn about a page that is in an iteration", () => {
  const iteration = {
    pagesByPhase: { discover: [{ slug: "gone" }] },
  } as unknown as Iteration;
  expect(warnings(LINKS, [iteration])).toEqual([]);
});

test("warns about unfinished work and a decision not to act that name nothing", () => {
  const plan = (status: string) => ({
    plan: { default: { steps: [{ id: "a", title: "A", status }] } },
  });
  expect(warnings(plan("pending"))).toEqual([
    ["plan-names-no-page", "record:plan:default"],
  ]);
  expect(warnings(plan("done"))).toEqual([]);
  expect(warnings({ decisions: { "dec-one": { noWork: true } } })).toEqual([
    ["no-work-without-problem", "record:decisions:dec-one"],
  ]);
});
