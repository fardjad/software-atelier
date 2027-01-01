import {
  OUTSIDE,
  type Outside,
  TEST_LAYERS,
  type TestLayerId,
} from "./layers.ts";
import type { TestCase, TestGroup, Tests } from "./schemas.ts";

/** What tests cost, and what they give up. */
export interface TestQualities {
  readonly tests: number;
  readonly files: number;
  readonly ms: number;
  /** Half of the tests are at least as fast. */
  readonly typicalMs: number;
  readonly slowest: TestCase | null;
  /** How many of the tests use each thing outside of their program. */
  readonly uses: Readonly<Partial<Record<Outside, number>>>;
  /** How many tests use nothing outside. */
  readonly isolated: number;
}

export function qualitiesOf(groups: readonly TestGroup[]): TestQualities {
  const tests = groups.flatMap((g) => g.tests);
  const byTime = [...tests].sort((a, b) => a.ms - b.ms);
  const uses: Partial<Record<Outside, number>> = {};
  for (const group of groups) {
    for (const use of group.uses ?? []) {
      uses[use] = (uses[use] ?? 0) + group.tests.length;
    }
  }
  return {
    tests: tests.length,
    files: groups.length,
    ms: tests.reduce((sum, t) => sum + t.ms, 0),
    typicalMs: byTime[Math.floor((byTime.length - 1) / 2)]?.ms ?? 0,
    slowest: byTime.at(-1) ?? null,
    uses,
    isolated: groups
      .filter((g) => !g.uses?.length)
      .reduce((sum, g) => sum + g.tests.length, 0),
  };
}

/**
 * The fewest files that take half of the time of all of them, with the slowest first. It is where
 * a cheaper test saves most, and says nothing about whether one is possible.
 */
export function halfOfTime(
  groups: readonly TestGroup[],
): readonly { readonly group: TestGroup; readonly ms: number }[] {
  const byTime = groups
    .map((group) => ({ group, ms: qualitiesOf([group]).ms }))
    .sort((a, b) => b.ms - a.ms);
  const all = byTime.reduce((sum, g) => sum + g.ms, 0);
  let before = 0;
  return byTime.filter(({ ms }) => {
    const counts = before < all / 2;
    before += ms;
    return counts;
  });
}

export interface PyramidLayer extends TestQualities {
  readonly layer: TestLayerId;
  readonly groups: readonly TestGroup[];
  readonly covered: number | null;
  readonly onlyHere: number | null;
}

/** All layers, also those without tests, with the highest first. */
export const pyramidOf = (tests: Tests): readonly PyramidLayer[] =>
  TEST_LAYERS.map((layer) => {
    const groups = tests.groups.filter((g) => g.layer === layer);
    const code = tests.layers.find((l) => l.layer === layer);
    return {
      layer,
      groups,
      ...qualitiesOf(groups),
      covered: code?.covered ?? null,
      onlyHere: code?.onlyHere ?? null,
    };
  });

export const FINDINGS = {
  failed: "Fails",
  gap: "Nothing tests it",
  "not-compared": "Played, and compared with nothing",
  unplaced: "No layer yet",
  "no-reason": "No reason to be this high",
  "could-be-lower": "Could be lower",
  "uses-outside": "A unit test that uses something outside",
} as const;
export type TestFindingKind = keyof typeof FINDINGS;

export interface TestFinding {
  readonly kind: TestFindingKind;
  /** What it is about, such as the title of a group. */
  readonly about: string;
  readonly text: string;
  readonly file?: string;
  readonly layer?: TestLayerId;
  readonly piece?: string;
}

export const titleOf = ({ title, file }: TestGroup): string =>
  title ?? file.slice(file.lastIndexOf("/") + 1);

export const needsReason = ({ layer, reason }: TestGroup): boolean =>
  layer !== undefined && layer !== "unit" && !reason;

/** What to look at, with the most important first. None of it depends on a number to reach. */
export function findingsOf(tests: Tests): readonly TestFinding[] {
  const found: TestFinding[] = tests.gaps.map(
    ({ title, risk, next, layer, piece }) => ({
      kind: "gap",
      about: title,
      text: next ? `${risk} ${next}` : risk,
      ...(layer ? { layer } : {}),
      ...(piece ? { piece } : {}),
    }),
  );
  for (const { name, comparedBy, notNeeded } of tests.played) {
    const isThere = tests.groups.some((g) => g.file === comparedBy);
    if (notNeeded || isThere) continue;
    found.push({
      kind: "not-compared",
      about: name,
      text: comparedBy
        ? `${comparedBy} should compare it with the real one, but no such test ran.`
        : "If the real one changes, the tests still pass.",
    });
  }
  for (const group of tests.groups) {
    const { file, layer, piece, lower, uses = [] } = group;
    const add = (kind: TestFindingKind, text: string) =>
      found.push({
        kind,
        about: titleOf(group),
        text,
        file,
        ...(layer ? { layer } : {}),
        ...(piece ? { piece } : {}),
      });
    for (const { name } of group.tests.filter((t) => t.status === "failed")) {
      add("failed", name);
    }
    if (!layer) {
      add("unplaced", "Read it, and say what it protects and in which layer.");
      continue;
    }
    if (needsReason(group)) {
      add("no-reason", "Say why no lower layer can show this, or move it.");
    }
    if (lower) add("could-be-lower", lower.how);
    if (layer === "unit" && uses.length > 0) {
      add("uses-outside", `It uses ${uses.map((u) => OUTSIDE[u]).join(", ")}.`);
    }
  }
  const order = Object.keys(FINDINGS);
  return found.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
}
