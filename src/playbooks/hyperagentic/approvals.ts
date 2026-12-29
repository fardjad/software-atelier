import type { RecordSaveContext } from "../../model/index.ts";
import { artifactsOf } from "./chains.ts";
import { checkPlan } from "./needed-steps.ts";
import { answerText } from "./questions.ts";
import {
  type Approval,
  approvalSchema,
  chainIdOf,
  type Decision,
  type Question,
  type Replacement,
} from "./schemas.ts";

type Data = Readonly<Record<string, unknown>>;

/** Applies the rules of the Playbook, whichever way a record is saved. */
export function checkRecord(ctx: RecordSaveContext): Data {
  if (ctx.collection === "decisions") {
    checkDecisionId(ctx);
    return checkNoWork(ctx, checkDecision(ctx));
  }
  if (ctx.collection === "chains") return checkChain(ctx);
  if (ctx.collection === "plan") return checkPlan(ctx);
  if (ctx.collection === "questions") {
    checkQuestionId(ctx);
    return recordWhereAsked({ ...ctx, data: recordWhereAnswered(ctx) });
  }
  return ctx.data;
}

/**
 * Only the user accepts a decision, so an accepted decision links to what they said. Decisions
 * that were accepted before this rule keep their status without a link.
 */
function checkDecision(ctx: RecordSaveContext): Data {
  const {
    approval: given,
    replacement,
    ...data
  } = ctx.data as Data & Partial<Pick<Decision, "approval" | "replacement">>;
  const previous = ctx.previous?.data as Partial<Decision> | undefined;
  // Decisions were accepted by default when they were saved without a status.
  const wasAccepted =
    previous !== undefined && (previous.status ?? "accepted") === "accepted";
  const status =
    ctx.input.status ??
    (wasAccepted ? "accepted" : (previous?.status ?? "proposed"));
  if (status === "replaced") {
    return replaceDecision(ctx, data, previous, replacement);
  }
  if (status !== "accepted") return { ...data, status };
  if (
    previous?.status === "replaced" &&
    given &&
    refersToSame(given, previous.approval)
  ) {
    throw new Error(
      "This approval is from before the decision was replaced. Using it again needs a new one.",
    );
  }

  const sameVerdict =
    wasAccepted && previous.verdict?.trim() === String(data.verdict).trim();
  // Only the user confirms an approval, so the field is ignored if anyone else sends it.
  if (sameVerdict && given?.confirmedAt && ctx.origin === "browser") {
    const now = new Date().toISOString();
    const approval = previous.approval ?? { kind: "button", at: now };
    return { ...data, status, approval: { confirmedAt: now, ...approval } };
  }
  if (sameVerdict && (!given || refersToSame(given, previous.approval))) {
    return {
      ...data,
      status,
      ...(previous.approval ? { approval: previous.approval } : {}),
    };
  }
  if (!given) {
    throw new Error(
      wasAccepted
        ? "Changing the verdict of an accepted decision needs a new approval. Pass `approval`, or save it with the status `proposed`."
        : 'Only the user can accept a decision. Link to what they said with `approval`: {"kind":"comment","id":"..."}, {"kind":"question","id":"..."}, {"kind":"message"} for what they last typed to you in your console, or {"kind":"quote","quote":"..."}. Otherwise save it with the status `proposed`.',
    );
  }
  const reused = wasAccepted && refersToSame(given, previous.approval);
  const approval =
    reused && given.kind !== "question" ? null : resolveApproval(given, ctx);
  // A question that was answered again since then approves something new.
  const oldMessage =
    approval?.kind === "message" &&
    wasAccepted &&
    refersToSame(approval, previous.approval);
  if (
    !approval ||
    oldMessage ||
    (reused && approval.at === previous.approval?.at)
  ) {
    throw new Error(
      "This approval is for the earlier verdict. Changing the verdict needs a new one.",
    );
  }
  return { ...data, status, approval };
}

/**
 * Only the user decides that problems need no work. Accepting a decision approves this too, so
 * only what is added to an accepted decision needs an approval of its own.
 */
function checkNoWork(ctx: RecordSaveContext, checked: Data): Data {
  const { noWorkApproval: _given, ...data } = checked as Data &
    Partial<Decision>;
  const previous = ctx.previous?.data as Partial<Decision> | undefined;
  if (!data.noWork || data.status === "proposed") return data;
  const kept = {
    ...data,
    ...(previous?.noWorkApproval
      ? { noWorkApproval: previous.noWorkApproval }
      : {}),
  };
  if (data.status === "replaced") return kept;
  const wasAccepted =
    previous !== undefined && (previous.status ?? "accepted") === "accepted";
  if (!wasAccepted || previous.verdict?.trim() !== data.verdict?.trim()) {
    return data;
  }
  const given = (ctx.data as Partial<Decision>).noWorkApproval;
  const known = new Set(previous.noWork ? previous.problems : []);
  const added = (data.problems ?? []).filter((slug) => !known.has(slug));
  if (previous.noWork && added.length === 0) {
    const before = previous.noWorkApproval;
    return before && given?.confirmedAt && ctx.origin === "browser"
      ? {
          ...data,
          noWorkApproval: { confirmedAt: new Date().toISOString(), ...before },
        }
      : kept;
  }
  if (!given) {
    throw new Error(
      "Only the user decides that a problem needs no work. Link to what they said about it with `noWorkApproval`, in the same form as `approval`.",
    );
  }
  const noWorkApproval = resolveApproval(given, ctx);
  const isOld = [previous.approval, previous.noWorkApproval].some(
    (old) =>
      noWorkApproval.kind !== "button" &&
      refersToSame(noWorkApproval, old) &&
      // A question that was answered again since then approves something new.
      (noWorkApproval.kind !== "question" || noWorkApproval.at === old?.at),
  );
  if (isOld) {
    throw new Error(
      "This approval is from before `noWork` or its problems were changed. That needs a new one.",
    );
  }
  return { ...data, noWorkApproval };
}

/** A decision with the id of an archived one would not count for a new problem of the same name. */
function checkDecisionId({ id, previous, iterations }: RecordSaveContext) {
  const isTaken = iterations.some((it) =>
    artifactsOf(it).chains?.some((c) => c.decisions.some((d) => d.id === id)),
  );
  if (!previous && isTaken) {
    throw new Error(
      `An iteration already has a decision with the id "${id}". Choose another one.`,
    );
  }
}

/** A question with the id of an archived one would belong to the archived page. */
function checkQuestionId({ id, previous, iterations }: RecordSaveContext) {
  const isTaken = iterations.some((it) =>
    artifactsOf(it).openQuestions?.includes(id),
  );
  if (!previous && isTaken) {
    throw new Error(
      `An iteration already has a question with the id "${id}". Choose another one.`,
    );
  }
}

/** Two records for one problem could disagree about it, so the id follows from the problem. */
function checkChain({ id, data }: RecordSaveContext): Data {
  const expected = chainIdOf(String(data.problem));
  if (id !== expected || data.id !== expected) {
    throw new Error(
      `The record for the problem "${data.problem}" needs the id "${expected}".`,
    );
  }
  return data;
}

/** Marks an accepted decision as replaced. Only the user decides that, as with accepting one. */
function replaceDecision(
  ctx: RecordSaveContext,
  data: Data,
  previous: Partial<Decision> | undefined,
  given: Partial<Replacement> | undefined,
): Data {
  const status = "replaced";
  if (!previous || previous.status === "proposed") {
    throw new Error(
      "Only an accepted decision can be replaced. Delete a proposal that is not needed any more.",
    );
  }
  if (previous.verdict?.trim() !== String(data.verdict).trim()) {
    throw new Error(
      "Keep the verdict of a replaced decision. Write the new choice in the decision that replaces it.",
    );
  }
  const kept = previous.approval ? { approval: previous.approval } : {};
  const before = previous.replacement;
  const by = [...new Set(given?.by ?? before?.by ?? [])];
  const reason = (given?.reason ?? before?.reason)?.trim();
  const details = {
    ...(by.length > 0 ? { by } : {}),
    ...(reason ? { reason } : {}),
  };
  if (
    before &&
    before.by?.join() === details.by?.join() &&
    before.reason === details.reason &&
    (!given?.approval || refersToSame(given.approval, before.approval))
  ) {
    const confirmed =
      given?.approval?.confirmedAt && ctx.origin === "browser"
        ? { confirmedAt: new Date().toISOString() }
        : {};
    const approval = { ...confirmed, ...before.approval };
    return { ...data, status, ...kept, replacement: { ...before, approval } };
  }
  if (by.length === 0 && !reason) {
    throw new Error(
      'Say what replaces the decision, or why it no longer applies: "replacement": {"by": ["<decision-id>"], "reason": "...", "approval": {...}}.',
    );
  }
  for (const id of by) {
    const other = ctx.records.decisions?.find((r) => r.id === id);
    if (id === ctx.id || other?.data.status !== "accepted") {
      throw new Error(
        `"${id}" cannot replace this decision. Name another decision that is accepted.`,
      );
    }
  }
  if (!given?.approval) {
    throw new Error(
      "Only the user can replace a decision. Link to what they said with `approval` in `replacement`.",
    );
  }
  const approval = resolveApproval(given.approval, ctx);
  return { ...data, status, ...kept, replacement: { ...details, approval } };
}

function refersToSame(a: Approval, b: Approval | undefined): boolean {
  return (
    b !== undefined &&
    a.kind === b.kind &&
    a.id === b.id &&
    (a.id !== undefined || a.quote === b.quote)
  );
}

/** Checks what can be checked, and copies the words of the user so that they stay readable. */
function resolveApproval(given: Approval, ctx: RecordSaveContext): Approval {
  const { kind, id, quote } = approvalSchema.parse(given);
  const now = new Date().toISOString();
  switch (kind) {
    case "comment": {
      const comment = ctx.comments.find((c) => c.id === id);
      if (!comment) throw new Error(`Comment "${id}" not found.`);
      if (comment.author !== "human") {
        throw new Error(`Comment "${id}" was not written by the user.`);
      }
      return { kind, id: comment.id, quote: comment.body, at: now };
    }
    case "question": {
      const record = ctx.records.questions?.find((r) => r.id === id);
      const question = record?.data as unknown as Question | undefined;
      if (!record || !question) throw new Error(`Question "${id}" not found.`);
      const { answer } = question;
      const words = answerText(question);
      if (ctx.origin === "agent" && answer?.answeredIn === "agent") {
        throw new Error(`Question "${id}" was not answered by the user.`);
      }
      if (question.status !== "answered" || !answer || !words) {
        throw new Error(`Question "${id}" is not answered.`);
      }
      return {
        kind,
        id: record.id,
        quote: words,
        at: answer.answeredAt,
        ...(answer.answeredIn ? { answeredIn: answer.answeredIn } : {}),
      };
    }
    case "message": {
      const message = ctx.messages.findLast(
        (m) =>
          (!id || m.id === id) && (!quote || m.text.includes(quote.trim())),
      );
      if (!message) {
        throw new Error("The user did not type such a message to you.");
      }
      return { kind, id: message.id, quote: message.text, at: message.at };
    }
    case "quote":
      // Atelier knows everything that the user tells a built-in agent, so it can link to it.
      if (ctx.origin === "agent") {
        throw new Error(
          "Link to the comment or the question in which the user approved this, or use the kind `message` if they typed it to you. A quote is not enough.",
        );
      }
      if (!quote?.trim()) {
        throw new Error("Quote the message in which the user approved this.");
      }
      return { kind, quote: quote.trim(), at: now };
    case "button":
      if (ctx.origin !== "browser") {
        throw new Error(
          "Only the user can accept a decision with the button in the browser.",
        );
      }
      return { kind, at: now };
  }
}

/** Remembers who asked a question, whatever the caller says about it. Older ones do not have it. */
function recordWhereAsked({ data, previous, origin }: RecordSaveContext) {
  const { askedIn: _claimed, ...rest } = data as Partial<Question>;
  const askedIn = previous
    ? (previous.data as Partial<Question>).askedIn
    : origin;
  return { ...rest, ...(askedIn ? { askedIn } : {}) };
}

/** Remembers whether an answer came from the browser, whatever the caller says about it. */
function recordWhereAnswered({ data, previous, origin }: RecordSaveContext) {
  const { answer } = data as Partial<Pick<Question, "answer">>;
  if (!answer) return data;
  const before = (previous?.data as Partial<Question> | undefined)?.answer;
  const { answeredIn: _claimed, ...given } = answer;
  const unchanged =
    before !== undefined &&
    before.answeredAt === answer.answeredAt &&
    before.freeText === answer.freeText &&
    before.selectedOptionIds.join() === answer.selectedOptionIds.join();
  if (!unchanged && origin === "agent") {
    throw new Error(
      "Only the user can answer a question. Save it without an answer, and wait for it.",
    );
  }
  const answeredIn = unchanged ? before.answeredIn : origin;
  return {
    ...data,
    answer: { ...given, ...(answeredIn ? { answeredIn } : {}) },
  };
}
