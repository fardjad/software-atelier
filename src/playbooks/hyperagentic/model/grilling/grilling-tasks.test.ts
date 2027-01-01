import { describe, expect, test } from "bun:test";
import type { CollectionRecord } from "../../../../model/index.ts";
import { PLAN } from "../plans/index.ts";
import { grillingOrigin, roundTask } from "./grilling-tasks.ts";
import { type Grilling, grillingSchema } from "./schemas.ts";

const round = (by: "interview" | "fresh", more: object = {}) => ({
  ...{ by, summary: "Looked at it", found: [], questions: [] },
  at: "2026-01-01T00:00:00.000Z",
  ...more,
});
const grillingWith = (rounds: readonly object[], more: object = {}) =>
  grillingSchema.parse({
    ...{ id: "grill-login", page: "login", title: "Login", phase: "plan" },
    ...{ status: "running", repeat: true, maxRounds: 5 },
    startedAt: "2026-01-01T00:00:00.000Z",
    rounds,
    ...more,
  }) as Grilling;

describe("the task for a round", () => {
  const messageOf = (rounds: readonly object[], more: object = {}) =>
    roundTask(grillingWith(rounds, more), {}).message;

  test("is about the page, and about what the user wants to have looked at", () => {
    const more = { note: "The errors", dependsOn: [PLAN] };
    for (const message of [
      messageOf([], more),
      messageOf([round("interview", { found: ["One"] })], more),
    ]) {
      expect(message).toContain("The user wants you to look at this: The err");
      expect(message).toContain("This is a plan.");
    }
    expect(messageOf([])).not.toContain("This is a plan.");
  });

  test("has what the check before it found", () => {
    const message = messageOf([
      round("interview"),
      round("fresh", { found: ["It forgets the timeout"], minor: ["A row"] }),
    ]);
    expect(message).toContain("- It forgets the timeout\n- A row");
  });

  test("only corrects small points if a fresh agent found nothing else", () => {
    const message = messageOf([
      round("interview"),
      round("fresh", { minor: ["A missing row"] }),
    ]);
    expect(message).toContain("only found small points");
    expect(message).toContain("- A missing row");
  });

  test("only checks the last corrections at the limit", () => {
    const message = messageOf(
      [
        round("interview", { found: ["One"] }),
        round("fresh", { found: ["Two"] }),
        round("interview", { found: ["Two, corrected"] }),
      ],
      { maxRounds: 3 },
    );
    expect(message).toContain("Check the last corrections");
    expect(message).toContain("- Two\n- Two, corrected");
    expect(message).not.toContain("- One");
    // Without a correction, the check is about the whole page.
    expect(messageOf([round("interview")], { maxRounds: 1 })).toContain(
      "Find contradictions",
    );
  });
});

describe("what the inbox says after a round", () => {
  /** After the last of these rounds, or after one that nobody saved. */
  const noticeOf = (
    rounds: readonly object[],
    more: object = {},
    records: Record<string, CollectionRecord[]> = {},
  ) => {
    const grilling = grillingWith(rounds, more);
    const before = { ...grilling, rounds: grilling.rounds.slice(0, -1) };
    const data = grilling as unknown as CollectionRecord["data"];
    return grillingOrigin.inboxNotice?.(
      roundTask(before, {}).origin?.id ?? "",
      {
        grillings: [
          { collection: "grillings", id: grilling.id, data },
        ] as unknown as CollectionRecord[],
        ...records,
      },
    );
  };
  const item = (id: string, before?: string, after?: string) => ({
    ...{ id, before, after },
  });
  const changed = (...items: object[]) => ({ changes: { items } });

  test("is nothing if the next one starts by itself", () => {
    expect(noticeOf([round("interview", { found: ["One"] })])).toBeNull();
  });

  test("is how much the rounds changed if the grilling passed", () => {
    const summaryOf = (first: object, more: object = {}) =>
      noticeOf([round("interview", first), round("fresh", changed())], {
        status: "clear",
        ...more,
      })?.summary;
    const passed =
      'The grilling of "Login" passed after 2 rounds with no open points.';
    expect(summaryOf(changed())).toBe(
      `${passed} No sections changed during the grilling.`,
    );
    const two = changed(item("a", "1", "2"), item("b", undefined, "1"));
    expect(summaryOf(two, { dependsOn: [PLAN] })).toBe(
      `${passed} 2 steps changed during the grilling.`,
    );
    // Nobody compared in a round from before, so the number would not be complete.
    expect(summaryOf({})).toBe(passed);
  });

  test("is how many points are open if the grilling stopped", () => {
    const stopped = (rounds: readonly object[], reason: string) =>
      noticeOf(rounds, { status: "stopped", reason });
    const found = { found: ["Two"], minor: ["Three"] };
    expect(
      stopped([round("interview"), round("fresh", found)], "limit"),
    ).toMatchObject({
      kind: "stopped",
      summary:
        'The grilling of "Login" stopped after 2 rounds with 2 points open.',
      link: { page: "login", anchor: "grilling-points-login" },
    });
    expect(stopped([], "agent")).toMatchObject({
      kind: "stopped",
      summary:
        'The grilling of "Login" stopped after 0 rounds with no open points, because an agent did not finish its round.',
    });
  });
});
