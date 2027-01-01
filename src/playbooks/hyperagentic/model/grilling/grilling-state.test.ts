import { expect, test } from "bun:test";
import { endOf, nextPart } from "./grilling-state.ts";
import type { Grilling, GrillingRound } from "./schemas.ts";

type Report = Partial<Pick<GrillingRound, "found" | "minor" | "questions">>;

const NOTHING: Report = {};
const FOUND: Report = { found: ["A gap"] };
const MINOR: Report = { minor: ["A missing row"] };
const ASKED: Report = { questions: ["q"] };

/** Who does the next round after these, or how the grilling ended. */
function after(
  reports: readonly Report[],
  options: Partial<Pick<Grilling, "maxRounds" | "repeat">> = {},
) {
  let grilling = {
    ...{ status: "running", repeat: true, maxRounds: 5, rounds: [] },
    ...options,
  } as unknown as Grilling;
  for (const report of reports) {
    expect(endOf(grilling)).toBeNull();
    const round = { found: [], questions: [], ...report };
    const by = nextPart(grilling);
    grilling = {
      ...grilling,
      rounds: [...grilling.rounds, { ...round, by, summary: "", at: "" }],
    };
  }
  const end = endOf(grilling);
  return end ? (end.reason ?? end.status) : nextPart(grilling);
}

test("a fresh agent checks when the interview has nothing left to ask", () => {
  expect(after([])).toBe("interview");
  expect(after([ASKED])).toBe("interview");
  expect(after([ASKED, FOUND])).toBe("fresh");
});

test("a grilling is clear once a fresh agent finds nothing", () => {
  expect(after([NOTHING, FOUND])).toBe("interview");
  expect(after([NOTHING, ASKED, NOTHING])).toBe("fresh");
  expect(after([NOTHING, ASKED, NOTHING, NOTHING])).toBe("clear");
});

test("small points are corrected once, and the grilling is clear then", () => {
  expect(after([FOUND, MINOR])).toBe("interview");
  expect(after([FOUND, MINOR, MINOR])).toBe("clear");
  // Something serious that turns up on the way is checked like any other correction.
  expect(after([FOUND, MINOR, FOUND])).toBe("fresh");
});

test("a grilling stops at its limit if a fresh agent still finds something", () => {
  expect(after([FOUND, FOUND], { maxRounds: 2 })).toBe("limit");
  expect(after([NOTHING, NOTHING], { maxRounds: 2 })).toBe("clear");
  expect(after([ASKED], { maxRounds: 1 })).toBe("limit");
});

test("one last check follows if the limit ends on a correction", () => {
  const upToLimit = [FOUND, FOUND, FOUND];
  const maxRounds = 3;
  expect(after(upToLimit, { maxRounds })).toBe("fresh");
  expect(after([...upToLimit, NOTHING], { maxRounds })).toBe("clear");
  // It happens once, so a grilling always ends.
  expect(after([...upToLimit, FOUND], { maxRounds })).toBe("limit");
  expect(after([...upToLimit, MINOR, FOUND], { maxRounds })).toBe("limit");
});

test("a single round has no check, also at the limit", () => {
  const once = { repeat: false };
  expect(after([ASKED], once)).toBe("one-round");
  expect(after([FOUND], { ...once, maxRounds: 1 })).toBe("one-round");
});
