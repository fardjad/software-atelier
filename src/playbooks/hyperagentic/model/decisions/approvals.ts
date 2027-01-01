import type {
  DecisionContext,
  RecordDeleteContext,
  RecordSaveContext,
} from "../../../../model/index.ts";
import { answerText, labelsOf } from "./questions.ts";
import { isRemoved } from "./removal.ts";
import {
  type Approval,
  approvalSchema,
  type Decision,
  type Question,
  type Replacement,
} from "./schemas.ts";

type Data = Readonly<Record<string, unknown>>;

export function checkDecisionSave(
  ctx: RecordSaveContext,
  isArchived: () => boolean,
): Data {
  checkArchivedId(ctx, isArchived, "decision");
  const checked = recordWhoProposed(ctx, checkNoWork(ctx, checkDecision(ctx)));
  if (!ctx.mayDecide) {
    checkDecidesNothing(ctx.previous?.data, checked, decidedIn);
  }
  return checked;
}

export function checkQuestionSave(
  ctx: RecordSaveContext,
  isArchived: () => boolean,
): Data {
  checkArchivedId(ctx, isArchived, "question");
  if (isRemoved(ctx.data) || isRemoved(ctx.previous?.data)) {
    throw new Error(
      "A question is only removed when its page is deleted, and nobody can change it then. Ask a new one.",
    );
  }
  const { removal: _claimed, ...data } = ctx.data;
  const checked = recordWhereAsked({
    ...ctx,
    data: recordWhereAnswered({ ...ctx, data }),
  });
  if (!ctx.mayDecide) {
    checkDecidesNothing(ctx.previous?.data, checked, answeredIn);
  }
  return checked;
}

/** Whoever may not decide can delete a proposal and an open question, and nothing more. */
export function checkDecisionDelete({
  collection,
  record,
  mayDecide,
}: RecordDeleteContext): void {
  if (mayDecide) return;
  if (collection === "decisions") {
    checkDecidesNothing(record.data, {}, decidedIn);
  } else if (collection === "questions") {
    checkDecidesNothing(record.data, {}, answeredIn);
  }
}

/** What a person decided in a decision. Decisions without a status count as accepted. */
const decidedIn = (data: Data | undefined): unknown => {
  const { status, approval, noWorkApproval, replacement } = (data ??
    {}) as Partial<Decision>;
  const isDecided =
    data !== undefined && data.verdict !== undefined && status !== "proposed";
  return isDecided
    ? [status ?? "accepted", approval, noWorkApproval, replacement]
    : [];
};

const answeredIn = (data: Data | undefined): unknown => {
  const { status, answer } = (data ?? {}) as Partial<Question>;
  return status === "answered" || answer ? [status, answer] : [];
};

/** Throws if saving `next` would add, change, or remove what a person decided. */
function checkDecidesNothing(
  previous: Data | undefined,
  next: Data,
  decided: (data: Data | undefined) => unknown,
): void {
  if (sorted(decided(previous)) === sorted(decided(next))) return;
  throw new Error(
    "This accepts, answers, or takes back something, and you need the permission `decide` for that. Nothing was changed.",
  );
}

/** As text that does not depend on the order in which the fields were saved. */
const sorted = (value: unknown): string =>
  JSON.stringify(value, (_key, part) =>
    part && typeof part === "object" && !Array.isArray(part)
      ? Object.fromEntries(
          Object.entries(part).sort(([a], [b]) => (a < b ? -1 : 1)),
        )
      : part,
  );

function recordWhoProposed(
  { previous, actor }: RecordSaveContext,
  data: Data,
): Data {
  const { proposedBy: _claimed, ...rest } = data as Partial<Decision>;
  const proposedBy = previous
    ? (previous.data as Partial<Decision>).proposedBy
    : actor;
  return { ...rest, ...(proposedBy ? { proposedBy } : {}) };
}

function checkArchivedId(
  { id, previous }: RecordSaveContext,
  isArchived: () => boolean,
  kind: "decision" | "question",
): void {
  if (!previous && isArchived()) {
    throw new Error(
      `An iteration already has a ${kind} with the id "${id}". Choose another one.`,
    );
  }
}

/**
 * Only the user accepts a decision, so an accepted decision links to what they said. Decisions
 * that were accepted before this rule keep their status without a link.
 */
function checkDecision(ctx: RecordSaveContext): Data {
  const {
    approval: given,
    replacement,
    removal: _claimed,
    ...data
  } = ctx.data as Data &
    Partial<Pick<Decision, "approval" | "replacement" | "removal">>;
  const previous = ctx.previous?.data as Partial<Decision> | undefined;
  // Decisions were accepted by default when they were saved without a status.
  const wasAccepted =
    previous !== undefined && (previous.status ?? "accepted") === "accepted";
  const status =
    ctx.input.status ??
    (wasAccepted ? "accepted" : (previous?.status ?? "proposed"));
  if (status === "removed") return keepRemoved(data, previous);
  if (status === "replaced") {
    return replaceDecision(ctx, data, previous, replacement);
  }
  if (status !== "accepted") {
    if (previous?.status === "removed" || previous?.status === "replaced") {
      throw new Error(
        `This decision was ${previous.status}. Accept it again with a new approval, or propose a new one.`,
      );
    }
    return { ...data, status };
  }
  if (
    (previous?.status === "replaced" || previous?.status === "removed") &&
    given &&
    refersToSame(given, previous.approval)
  ) {
    throw new Error(
      `This approval is from before the decision was ${previous.status}. Using it again needs a new one.`,
    );
  }

  const sameVerdict =
    wasAccepted && previous.verdict?.trim() === String(data.verdict).trim();
  // Only the user confirms an approval, so the field is ignored if anyone else sends it.
  if (sameVerdict && given?.confirmedAt && ctx.origin === "browser") {
    const confirmed = confirmationIn(ctx);
    const approval = previous.approval ?? {
      kind: "button",
      at: confirmed.confirmedAt,
      ...(ctx.actor ? { by: ctx.actor } : {}),
    };
    return { ...data, status, approval: confirm(approval, confirmed) };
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
  if (data.status === "replaced" || data.status === "removed") return kept;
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
          noWorkApproval: confirm(before, confirmationIn(ctx)),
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

/** Only deleting a page removes a decision. What it said stays as it was. */
function keepRemoved(
  data: Data,
  previous: Partial<Decision> | undefined,
): Data {
  if (
    previous?.status !== "removed" ||
    previous.verdict?.trim() !== String(data.verdict).trim()
  ) {
    throw new Error(
      "A decision is only removed when its page is deleted, and its verdict stays then. To say that it no longer applies, replace it.",
    );
  }
  const { approval, replacement, removal } = previous;
  return {
    ...{ ...data, status: "removed" },
    ...(approval ? { approval } : {}),
    ...(replacement ? { replacement } : {}),
    ...(removal ? { removal } : {}),
  };
}

/** Marks an accepted decision as replaced. Only the user decides that, as with accepting one. */
function replaceDecision(
  ctx: RecordSaveContext,
  data: Data,
  previous: Partial<Decision> | undefined,
  given: Partial<Replacement> | undefined,
): Data {
  const status = "replaced";
  if (
    !previous ||
    previous.status === "proposed" ||
    previous.status === "removed"
  ) {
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
    const approval =
      given?.approval?.confirmedAt && ctx.origin === "browser"
        ? confirm(before.approval, confirmationIn(ctx))
        : before.approval;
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

type Confirmation = Required<Pick<Approval, "confirmedAt">> &
  Pick<Approval, "confirmedBy">;

const confirmationIn = ({ actor }: RecordSaveContext): Confirmation => ({
  confirmedAt: new Date().toISOString(),
  ...(actor ? { confirmedBy: actor } : {}),
});

/** The first confirmation stays. */
const confirm = (approval: Approval, confirmation: Confirmation): Approval =>
  approval.confirmedAt ? approval : { ...confirmation, ...approval };

function refersToSame(a: Approval, b: Approval | undefined): boolean {
  return (
    b !== undefined &&
    a.kind === b.kind &&
    a.id === b.id &&
    (a.id !== undefined || a.quote === b.quote)
  );
}

/** Checks what can be checked, and copies the words of the user so that they stay readable. */
export function resolveApproval(
  given: unknown,
  ctx: DecisionContext & Pick<RecordSaveContext, "records">,
): Approval {
  const { kind, id, quote } = approvalSchema.parse(given);
  const now = new Date().toISOString();
  /** For what they do now. Otherwise, it is from whoever said it. */
  const byCaller = ctx.actor ? { by: ctx.actor } : {};
  switch (kind) {
    case "comment": {
      const comment = ctx.comments.find((c) => c.id === id);
      if (!comment) throw new Error(`Comment "${id}" not found.`);
      if (comment.author !== "human") {
        throw new Error(`Comment "${id}" was not written by the user.`);
      }
      const { actor, editedBy } = comment;
      if (
        !ctx.saidByDecider(actor) ||
        (editedBy && !ctx.saidByDecider(editedBy))
      ) {
        throw noDecider(`Comment "${id}"`);
      }
      // Whoever changed the words last said them.
      const by = editedBy ?? actor;
      return {
        kind,
        id: comment.id,
        quote: comment.body,
        at: now,
        ...(by ? { by } : {}),
      };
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
      if (!ctx.saidByDecider(answer.by)) {
        throw noDecider(`The answer to question "${id}"`);
      }
      return {
        kind,
        id: record.id,
        quote: words,
        at: answer.answeredAt,
        ...(answer.answeredIn ? { answeredIn: answer.answeredIn } : {}),
        ...(answer.by ? { by: answer.by } : {}),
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
      if (!ctx.saidByDecider(message.by)) throw noDecider("This message");
      return {
        kind,
        id: message.id,
        quote: message.text,
        at: message.at,
        ...(message.by ? { by: message.by } : {}),
      };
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
      return { kind, quote: quote.trim(), at: now, ...byCaller };
    case "button":
      if (ctx.origin !== "browser") {
        throw new Error(
          "Only the user can approve something with a button in the browser.",
        );
      }
      return { kind, at: now, ...byCaller };
  }
}

const noDecider = (what: string) =>
  new Error(
    `${what} approves nothing, because it is not from somebody who may decide here now, or their key was ended. Somebody who may decide can do it in the browser. Until then, save a decision with the status \`proposed\`.`,
  );

/** Remembers who asked a question, whatever the caller says about it. Older ones do not have it. */
function recordWhereAsked({
  data,
  previous,
  origin,
  actor,
}: RecordSaveContext) {
  const {
    askedIn: _claimed,
    askedBy: _by,
    ...rest
  } = data as Partial<Question>;
  const { askedIn, askedBy }: Pick<Question, "askedIn" | "askedBy"> = previous
    ? (previous.data as Partial<Question>)
    : { askedIn: origin, ...(actor ? { askedBy: actor } : {}) };
  return {
    ...rest,
    ...(askedIn ? { askedIn } : {}),
    ...(askedBy ? { askedBy } : {}),
  };
}

/**
 * Remembers who answered, from where, and what the question said then, whatever the caller says
 * about it.
 */
function recordWhereAnswered({
  data,
  previous,
  origin,
  actor,
}: RecordSaveContext) {
  const { answer, prompt, options, status } = data as unknown as Question;
  const earlier = previous?.data as Partial<Question> | undefined;
  if (!answer) {
    // Otherwise a question would look settled, and nobody would see what was said.
    if (status === "answered" && earlier?.status !== "answered") {
      throw new Error("A question is only answered once it has an `answer`.");
    }
    return data;
  }
  const before = earlier?.answer;
  const {
    answeredIn: _claimed,
    by: _by,
    prompt: _prompt,
    selectedLabels: _labels,
    ...given
  } = answer;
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
  if (unchanged) return { ...data, answer: before };
  return {
    ...data,
    answer: {
      ...given,
      answeredIn: origin,
      ...(actor ? { by: actor } : {}),
      prompt,
      selectedLabels: labelsOf({ options }, answer.selectedOptionIds),
    },
  };
}
