import { describe, expect, test } from "bun:test";
import type { Comment, RecordSaveContext } from "../../../../model/index.ts";
import { checkDecisionSave, checkQuestionSave } from "./approvals.ts";
import { type Decision, decisionSchema, questionSchema } from "./schemas.ts";

const quote = (text: string) => ({ kind: "quote", quote: text });
const BUTTON = { kind: "button" };
const DECISION = { title: "Leave it", verdict: "We leave it as it is" };
const ACCEPTED = { ...DECISION, status: "accepted", approval: quote("Yes") };

/** Saves a decision over an earlier version of it. */
function save(
  previous: Decision | null,
  change: object,
  origin: "browser" | "cli" = "cli",
  /** What else is saved. */
  there: object = {},
): Decision {
  const input = { ...DECISION, ...change };
  return checkDecisionSave(
    {
      ...{ collection: "decisions", id: "d", input, origin, mayDecide: true },
      data: decisionSchema.parse({ id: "d", ...input }),
      previous: previous && { data: previous },
      ...{ records: {}, comments: [], messages: [], ...there },
      saidByDecider: () => true,
    } as unknown as RecordSaveContext,
    () => false,
  ) as unknown as Decision;
}

const CONFIRMED_AT = "2026-01-02T00:00:00.000Z";

describe("accepting a decision", () => {
  test("a new one is proposed, unless the user approved it", () => {
    expect(save(null, {}).status).toBe("proposed");
    expect(() => save(null, { status: "accepted" })).toThrow(
      "Only the user can accept",
    );
    expect(save(null, ACCEPTED)).toMatchObject({
      status: "accepted",
      approval: quote("Yes"),
    });
  });

  test.each([
    [{ kind: "comment", id: "nope" }, "not found"],
    [{ kind: "comment", id: "c" }, "not written by the user"],
    [{ kind: "question", id: "nope" }, "not found"],
    [{ kind: "question", id: "q" }, "not answered"],
    [{ kind: "quote" }, "Quote the message"],
    [BUTTON, "Only the user"],
  ])("%p is no approval", (approval, reason) => {
    const question = questionSchema.parse({ id: "q", title: "Which?" });
    const there = {
      comments: [{ id: "c", body: "I approve", author: "agent" }],
      records: { questions: [{ id: "q", data: question }] },
    };
    expect(() => save(null, { ...ACCEPTED, approval }, "cli", there)).toThrow(
      reason,
    );
  });

  test("the words are those of the comment, and stay when it is deleted", () => {
    const body = "Yes, leave it";
    const comment: Partial<Comment> = { id: "c", body, author: "human" };
    const approval = { kind: "comment", id: "c", quote: "I never said this" };
    const saved = save(null, { ...ACCEPTED, approval }, "cli", {
      comments: [comment],
    });
    expect(saved.approval).toMatchObject({ id: "c", quote: body });
    // Saving it again, with or without a status and approval, changes neither.
    for (const again of [{ ...saved, title: "New title" }, {}]) {
      expect(save(saved, again)).toMatchObject({
        status: "accepted",
        approval: saved.approval,
      });
    }
  });

  test("another verdict needs a new approval", () => {
    const at = "2025-12-31T00:00:00.000Z";
    const saved: Decision = {
      ...save(null, ACCEPTED),
      approval: { kind: "quote", quote: "Yes", at },
    };
    const verdict = "We change it";
    expect(() => save(saved, { ...saved, verdict })).toThrow("needs a new one");
    expect(() => save(saved, { verdict })).toThrow("needs a new approval");
    const approval = quote("Change it");
    expect(save(saved, { ...saved, verdict, approval })).toMatchObject({
      verdict,
      approval,
    });
    expect(save(saved, { ...saved, status: "proposed" })).not.toHaveProperty(
      "approval",
    );
  });

  test("an answer approves one verdict, and the next only once it is given again", () => {
    const answered = (day: number) => {
      const answer = {
        selectedOptionIds: [],
        freeText: "Yes",
        answeredAt: `2026-01-0${day}T00:00:00.000Z`,
      };
      const question = { id: "q", title: "Which?", status: "answered", answer };
      const data = questionSchema.parse(question);
      return { records: { questions: [{ id: "q", data }] } };
    };
    const approval = { kind: "question", id: "q" };
    const saved = save(null, { ...ACCEPTED, approval }, "cli", answered(1));
    const next = { ...saved, verdict: "We change it", approval };
    expect(() => save(saved, next, "cli", answered(1))).toThrow(
      "needs a new one",
    );
    expect(save(saved, next, "cli", answered(2)).approval).toMatchObject({
      at: "2026-01-02T00:00:00.000Z",
    });
  });

  test.each([
    ["an approval", { ...DECISION, status: "accepted" }],
    ["a status", DECISION],
  ])("one that was saved without %s stays accepted", (_what, data) => {
    const older = data as Decision;
    expect(save(older, { title: "Renamed" }).status).toBe("accepted");
    expect(() => save(older, { verdict: "We change it" })).toThrow(
      "needs a new approval",
    );
  });
});

describe("confirming an approval", () => {
  const confirmed = (approval: object) => ({
    status: "accepted",
    approval: { ...approval, confirmedAt: CONFIRMED_AT },
  });

  test("works only in the browser, and keeps what the user said", () => {
    const saved = save(null, ACCEPTED);
    const change = confirmed(quote("Yes"));
    expect(save(saved, change).approval).not.toHaveProperty("confirmedAt");
    expect(save(saved, change, "browser").approval).toMatchObject({
      ...quote("Yes"),
      confirmedAt: expect.any(String),
    });
  });

  test("gives one to a decision that was accepted without any", () => {
    const older = { ...DECISION, status: "accepted" } as Decision;
    expect(save(older, confirmed(BUTTON), "browser").approval).toMatchObject({
      ...BUTTON,
      confirmedAt: expect.any(String),
    });
  });

  test("does not count for the next verdict", () => {
    const saved = save(
      save(null, ACCEPTED),
      confirmed(quote("Yes")),
      "browser",
    );
    const next = { ...confirmed(quote("Change it")), verdict: "We change it" };
    expect(save(saved, next).approval).not.toHaveProperty("confirmedAt");
  });
});

describe("replacing a decision", () => {
  const old = save(null, ACCEPTED);
  const there = {
    records: {
      decisions: [
        { id: "d", data: old },
        { id: "new", data: old },
        { id: "idea", data: save(null, {}) },
      ],
    },
  };
  const approval = quote("The new one replaces it");
  const replace = (replacement?: object, previous = old) =>
    save(previous, { status: "replaced", replacement }, "cli", there);

  test.each([
    [undefined, "Say what replaces"],
    [{ approval }, "Say what replaces"],
    [{ by: ["new"] }, "Only the user can replace"],
    [{ by: ["d"], approval }, "cannot replace"],
    [{ by: ["idea"], approval }, "cannot replace"],
    [{ by: ["nope"], approval }, "cannot replace"],
    [{ by: ["new"], approval: BUTTON }, "Only the user"],
  ])("is refused with %p", (replacement, reason) => {
    expect(() => replace(replacement)).toThrow(reason);
  });

  test("needs one that was accepted", () => {
    expect(() =>
      replace({ reason: "Not needed", approval }, save(null, {})),
    ).toThrow("Only an accepted decision");
  });

  test("keeps both approvals, until the user wants to use it again", () => {
    const replaced = replace({ by: ["new"], approval });
    expect(replaced).toMatchObject({
      status: "replaced",
      approval: quote("Yes"),
      replacement: { by: ["new"], approval },
    });
    // Saving it again changes nothing, and the old approval does not bring it back.
    expect(save(replaced, { title: "Renamed" }, "cli", there)).toMatchObject({
      status: "replaced",
      replacement: replaced.replacement,
    });
    expect(() => save(replaced, { verdict: "We change it" })).toThrow("Keep");
    expect(() => save(replaced, ACCEPTED)).toThrow(
      "before the decision was replaced",
    );
    const again = { ...ACCEPTED, approval: quote("Use it again") };
    expect(save(replaced, again)).toMatchObject({ status: "accepted" });
    expect(save(replaced, again)).not.toHaveProperty("replacement");
  });
});

test("an answer keeps where it came from, whatever an agent says about it", () => {
  const answer = {
    ...{ selectedOptionIds: [], freeText: "Ten", answeredAt: CONFIRMED_AT },
    answeredIn: "browser",
  };
  const question = { title: "Which?", status: "answered", answer };
  const answerAfter = (previous: object | null) =>
    checkQuestionSave(
      {
        ...{ collection: "questions", id: "q", input: question },
        ...{ origin: "cli", mayDecide: true },
        data: questionSchema.parse({ id: "q", ...question }),
        previous: previous && { data: previous },
      } as unknown as RecordSaveContext,
      () => false,
    ).answer;
  expect(answerAfter(null)).toMatchObject({ answeredIn: "cli" });
  expect(answerAfter(question)).toMatchObject({ answeredIn: "browser" });
});

describe("a decision not to act", () => {
  const noWork = { problems: ["slow"], noWork: true };
  const accepted = save(null, ACCEPTED);
  const saved = save(accepted, {
    ...noWork,
    noWorkApproval: quote("Drop it"),
  });

  test("adding it to an accepted decision needs an approval of its own", () => {
    expect(() => save(accepted, noWork)).toThrow("Only the user decides");
    // The approval of the verdict is from before this.
    expect(() =>
      save(accepted, { ...noWork, noWorkApproval: quote("Yes") }),
    ).toThrow("needs a new one");
    expect(() => save(accepted, { ...noWork, noWorkApproval: BUTTON })).toThrow(
      "Only the user",
    );
    expect(saved).toMatchObject({
      approval: accepted.approval,
      noWorkApproval: { quote: "Drop it" },
    });
    const clicked = { ...noWork, noWorkApproval: BUTTON };
    expect(save(accepted, clicked, "browser").noWorkApproval).toMatchObject(
      BUTTON,
    );
  });

  test("the approval counts until a problem is added or `noWork` is removed", () => {
    expect(save(saved, noWork).noWorkApproval).toEqual(saved.noWorkApproval);

    const both = { problems: ["slow", "loud"], noWork: true };
    expect(() => save(saved, both)).toThrow("Only the user decides");
    expect(() =>
      save(saved, { ...both, noWorkApproval: quote("Drop it") }),
    ).toThrow("needs a new one");
    const second = save(saved, {
      ...both,
      noWorkApproval: quote("That one too"),
    });
    // A problem less needs no approval.
    expect(save(second, noWork).noWorkApproval).toEqual(second.noWorkApproval);

    // Without `noWork`, a problem is only a link.
    const link = save(saved, { problems: ["slow"] });
    expect(link.noWorkApproval).toBeUndefined();
    expect(() => save(link, noWork)).toThrow("Only the user decides");
  });

  test("accepting a decision or a new verdict also approves what comes with it", () => {
    const proposed = save(null, {});
    expect(proposed.status).toBe("proposed");
    const clicked = save(
      proposed,
      { ...noWork, status: "accepted", approval: BUTTON },
      "browser",
    );
    expect(clicked).toMatchObject({ status: "accepted", noWork: true });
    expect(clicked.noWorkApproval).toBeUndefined();
    const changed = { verdict: "Never", approval: quote("Never do it") };
    expect(save(accepted, { ...noWork, ...changed })).toMatchObject({
      ...{ status: "accepted", noWork: true, verdict: "Never" },
    });
  });
});
