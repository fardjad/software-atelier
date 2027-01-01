import type {
  CollectionRecordsMap,
  InboxNotice,
  NewTask,
  TaskOriginHandler,
} from "../../../../model/index.ts";
import { answerText, type Question } from "../decisions/index.ts";
import { PLAN, STEP_SIZE_RULE } from "../plans/index.ts";
import {
  changedCount,
  changesOf,
  correctedPoints,
  count,
  grillingOf,
  nextPart,
  nextScope,
  openPoints,
  pointsAnchor,
} from "./grilling-state.ts";
import type { Grilling } from "./schemas.ts";

/** Grills a page in rounds until a fresh agent finds nothing that matters. Each round is a task of its own. */
const GRILLING_ORIGIN = "grilling";

/** The start is a part of it, so a task of an earlier grilling cannot change a new one. */
const originIdOf = ({ page, startedAt }: Grilling, round: number): string =>
  `${page}@${startedAt}#${round}`;

export function roundOf(originId: string, records: CollectionRecordsMap) {
  const page = originId.slice(0, originId.indexOf("@"));
  const grilling = grillingOf(records, page);
  const round = Number(originId.slice(originId.lastIndexOf("#") + 1));
  return grilling && originIdOf(grilling, round) === originId
    ? { grilling, round }
    : null;
}

const PLAN_CHECKS = `This is a plan. Read its steps with \`atelier hyperagentic record get plan\`, and go through them in their order:
- Does each step have what it needs, or does a later step create it? Compare with \`dependsOn\`.
- Does everything still work after each step, also for the agent that executes the plan at that moment?
- Which code, stored data, command, or documentation is affected, but in no step?
- Can each condition in \`acceptance\` be checked, and could it be true although the goal is missed?
- Is every decision behind the plan covered, and does a step contradict one?
- Is a step too large? Judge it by this rule for plans: ${STEP_SIZE_RULE}`;

const SERIOUS_OR_MINOR =
  "Put a point in `found` if someone who follows the page would get a wrong result, lose data, or get stuck, or if it contradicts a decision. Put it in `minor` if a careful person would settle it correctly anyway. If you are not sure, it belongs in `found`.";

const FRESH_EYES =
  "Do not assume that they are right. If you know this page from earlier work, give the check to a subagent without that context, and report what it found.";

const listOf = (points: readonly string[]): string =>
  points.map((p) => `- ${p}`).join("\n");

/** What the agent does in a round, without what depends on earlier ones. */
function instructionsOf(grilling: Grilling): readonly string[] {
  const { page, title } = grilling;
  const scope = nextScope(grilling);
  if (scope === "minor-points") {
    return [
      `Correct the page "${title}" (${page}). A fresh agent checked it and only found small points. Check each one, and correct it where it applies. Do not look for anything else.`,
    ];
  }
  if (scope === "corrections") {
    return [
      `Check the last corrections of the page "${title}" (${page}) with fresh eyes. Other agents think that they are right. ${FRESH_EYES}`,
      `Look only at the parts of the page that belong to the points below, and at what depends on them. Is each point really settled? Does a correction contradict another part of the page, the code, or a decision? Check each suspicion before you report it, and leave out matters of style. Do not change anything. The task is done when you have reported, also if you found problems.\n${listOf(correctedPoints(grilling))}`,
      SERIOUS_OR_MINOR,
    ];
  }
  return nextPart(grilling) === "fresh"
    ? [
        `Check the page "${title}" (${page}) with fresh eyes. Other agents think that everything about it is clear. ${FRESH_EYES}`,
        "Find contradictions, gaps, wrong assumptions, and cases that nobody thought of. Compare what the page says with the code and with the decisions that it links to. Check each suspicion before you report it, and leave out matters of style. Do not change anything. The task is done when you have reported, also if you found problems.",
        SERIOUS_OR_MINOR,
      ]
    : [
        `Grill the page "${title}" (${page}). Read it, what it links to, and the code that it is about. Look for contradictions, gaps, wrong assumptions, and cases that nobody thought of. Check each suspicion before you act on it.`,
        "If there is only one right answer, correct the page yourself. If it is a real choice, ask the user, with a recommendation, examples, and the technical details that matter. Never ask for a fact that you can look up. Go on until you find nothing more, except what depends on an answer.",
      ];
}

const reportOf = (grilling: Grilling): string => {
  if (nextScope(grilling) === "minor-points") {
    return "List in `minor` what you corrected. The grilling is finished then. Only use `found` or `questions` if you notice something that would lead someone who follows the page to a wrong result, because the grilling then goes on.";
  }
  return nextPart(grilling) === "fresh"
    ? "List in `found` and `minor` what was wrong or missing, and put the questions in `questions` instead of saving them yourself. If you found nothing, leave all of them empty. Atelier sends the next round."
    : "List in `found` what was wrong or missing, also if you corrected it, and put the questions in `questions` instead of saving them yourself. If you found nothing, leave both empty. Atelier sends the next round.";
};

/** Where a grilling keeps the agent of its next round. */
export const agentFieldOf = (grilling: Grilling): "agent" | "freshAgent" =>
  nextPart(grilling) === "fresh" ? "freshAgent" : "agent";

export function roundTask(
  grilling: Grilling,
  records: CollectionRecordsMap,
): NewTask {
  const { page, title, phase, note, rounds } = grilling;
  const scope = nextScope(grilling);
  const part = nextPart(grilling);
  const agent = grilling[agentFieldOf(grilling)];
  const last = rounds.at(-1);
  const answers = (last?.questions ?? []).flatMap((id) => {
    const data = records.questions?.find((r) => r.id === id)?.data;
    if (!data) return [];
    const question = data as unknown as Question;
    return [`- ${question.title} (question ${id}): ${answerText(question)}`];
  });
  const isPlan = grilling.dependsOn.includes(PLAN);
  const parts = [...instructionsOf(grilling)];
  if (isPlan && scope === "page") parts.push(PLAN_CHECKS);
  if (note && scope === "page")
    parts.push(`The user wants you to look at this: ${note}`);
  if (part === "interview" && last) {
    parts.push(
      `What the earlier rounds found is in \`atelier hyperagentic record get grillings ${grilling.id}\`.`,
    );
  }
  if (part === "interview" && answers.length > 0) {
    parts.push(
      `The user answered the questions of the last round. Record each answer where it belongs, such as in a decision that links to the question and names its problems in \`problems\`, and apply it to the page. Then look at what follows from it.\n${answers.join("\n")}`,
    );
  }
  const reported =
    last?.by === "fresh" ? [...last.found, ...(last.minor ?? [])] : [];
  if (reported.length > 0) {
    parts.push(
      `A fresh agent found this. Check it, and correct the page or ask the user:\n${listOf(reported)}`,
    );
  }
  parts.push(
    `At the end, run the operation \`save-grilling-round\` with the page \`${page}\`, and then finish this task. ${reportOf(grilling)}`,
  );
  return {
    action: "grill",
    phase,
    target: { kind: "page", id: page, label: title },
    message: parts.join("\n\n"),
    origin: {
      kind: GRILLING_ORIGIN,
      id: originIdOf(grilling, rounds.length + 1),
    },
    ...(agent ? { chosenAgent: agent } : {}),
    metadata: { scope: "page", pageSlug: page, round: rounds.length + 1 },
  };
}

/**
 * What the inbox says once a round is done. Null if a later round says more, or if the next one
 * started by itself.
 */
function noticeOf(
  grilling: Grilling,
  round: number,
  records: CollectionRecordsMap,
): InboxNotice | null {
  const { page, title, status, reason, rounds } = grilling;
  const asked = rounds[round - 1]?.questions ?? [];
  if (rounds.length > round) return null;
  if (status === "running" && asked.length === 0) return null;

  const subject = `The grilling of "${title}"`;
  const after = `after ${count(rounds.length, "round")}`;
  const awaits = asked.map((id) => ({ collection: "questions", id }));
  const link = { page, label: "Open the page" };
  if (status === "running") {
    const summary = `${subject} asked you ${count(asked.length, "question")}.`;
    return { kind: "waiting", summary, awaits, link };
  }
  if (status === "clear") {
    const changes = changesOf(grilling);
    const what = grilling.dependsOn.includes(PLAN) ? "step" : "section";
    const number = changes && changedCount(changes);
    const changed =
      number === undefined
        ? ""
        : ` ${number === 0 ? `No ${what}s` : count(number, what)} changed during the grilling.`;
    return {
      summary: `${subject} passed ${after} with no open points.${changed}`,
      link,
    };
  }

  const points = openPoints(grilling, records);
  const unchecked =
    reason === "limit"
      ? ", but nobody checked its last corrections"
      : reason === "one-round"
        ? ", but without a check with fresh eyes"
        : "";
  const left =
    points > 0
      ? `with ${count(points, "point")} open`
      : `with no open points${unchecked}`;
  const why =
    reason === "agent" ? ", because an agent did not finish its round" : "";
  return {
    kind: "stopped",
    summary: `${subject} stopped ${after} ${left}${why}.`,
    ...(awaits.length > 0 ? { awaits } : {}),
    link:
      rounds.length > 0
        ? {
            page,
            anchor: pointsAnchor(page),
            label:
              points > 0
                ? "Show the open points"
                : "Show what the rounds found",
          }
        : link,
  };
}

export const grillingOrigin: Omit<TaskOriginHandler, "saveResult"> = {
  kind: GRILLING_ORIGIN,
  collection: "grillings",
  withdrawnReason: "The grilling was stopped or started again.",
  inboxNotice: (originId, records) => {
    const found = roundOf(originId, records);
    return found ? noticeOf(found.grilling, found.round, records) : undefined;
  },
  needs: (originId, records) => {
    const found = roundOf(originId, records);
    const by =
      found &&
      (found.grilling.rounds[found.round - 1]?.by ?? nextPart(found.grilling));
    return {
      role: by === "fresh" ? "reviewer" : "architect",
      dependencies: [],
    };
  },
  wantsResult: (originId, records) => {
    const found = roundOf(originId, records);
    if (!found) return false;
    const { status, reason, rounds } = found.grilling;
    return (
      found.round <= rounds.length ||
      status === "running" ||
      // The user can send a round again that an agent did not finish.
      reason === "agent"
    );
  },
};
