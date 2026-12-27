/** Grills a page in rounds until a fresh agent finds nothing. Each round is a task of its own. */
import { z } from "zod";
import {
  type CollectionRecordsMap,
  type JsonSchema,
  type Operation,
  type OperationContext,
  type OperationResult,
  type PageDocument,
  pageArtifactId,
  recordArtifactId,
  type SignalItem,
  type TaskSourceHandler,
} from "../../model/index.ts";
import {
  DEFAULT_ROUNDS,
  grillingIdOf,
  grillingOf,
  nextRole,
  openQuestions,
} from "./grilling-state.ts";
import { answerText } from "./questions.ts";
import {
  type Grilling,
  type GrillingRound,
  type Question,
  questionSchema,
} from "./schemas.ts";

const GRILLING_SOURCE = "grilling";
const PLAN = recordArtifactId("plan", "default");

/** The start is a part of it, so a task of an earlier grilling cannot change a new one. */
const sourceIdOf = ({ page, startedAt }: Grilling, round: number): string =>
  `${page}@${startedAt}#${round}`;

function roundOf(sourceId: string, records: CollectionRecordsMap) {
  const page = sourceId.slice(0, sourceId.indexOf("@"));
  const grilling = grillingOf(records, page);
  const round = Number(sourceId.slice(sourceId.lastIndexOf("#") + 1));
  return grilling && sourceIdOf(grilling, round) === sourceId
    ? { grilling, round }
    : null;
}

const PLAN_CHECKS = `This is a plan. Read its steps with \`atelier record get default --collection plan\`, and go through them in their order:
- Does each step have what it needs, or does a later step create it? Compare with \`dependsOn\`.
- Does everything still work after each step, also for the agent that executes the plan at that moment?
- Which code, stored data, command, or document is affected, but in no step?
- Can each condition in \`acceptance\` be checked, and could it be true although the goal is missed?
- Is every decision behind the plan covered, and does a step contradict one?`;

function roundTask(
  grilling: Grilling,
  records: CollectionRecordsMap,
): SignalItem {
  const { page, title, phase, note, rounds } = grilling;
  const role = nextRole(grilling);
  const agent = role === "fresh" ? grilling.freshAgent : grilling.agent;
  const last = rounds.at(-1);
  const answers = (last?.questions ?? []).flatMap((id) => {
    const data = records.questions?.find((r) => r.id === id)?.data;
    if (!data) return [];
    const question = data as unknown as Question;
    return [`- ${question.title} (question ${id}): ${answerText(question)}`];
  });
  const isPlan = grilling.dependsOn.includes(PLAN);
  const parts =
    role === "fresh"
      ? [
          `Check the page "${title}" (${page}) with fresh eyes. Other agents think that everything about it is clear. Do not assume that they are right. If you know this page from earlier work, give the check to a subagent without that context, and report what it found.`,
          "Find contradictions, gaps, wrong assumptions, and cases that nobody thought of. Compare what the page says with the code and with the decisions that it links to. Check each suspicion before you report it, and leave out matters of style. Do not change anything. The task is done when you have reported, also if you found problems.",
        ]
      : [
          `Grill the page "${title}" (${page}). Read it, what it links to, and the code that it is about. Look for contradictions, gaps, wrong assumptions, and cases that nobody thought of. Check each suspicion before you act on it.`,
          "If there is only one right answer, correct the page yourself. If it is a real choice, ask the user, with a recommendation, examples, and the technical details that matter. Never ask for a fact that you can look up. Go on until you find nothing more, except what depends on an answer.",
        ];
  if (isPlan) parts.push(PLAN_CHECKS);
  if (note) parts.push(`The user wants you to look at this: ${note}`);
  if (role === "interview" && last) {
    parts.push(
      `What the earlier rounds found is in \`atelier record get ${grilling.id} --collection grillings\`.`,
    );
  }
  if (role === "interview" && answers.length > 0) {
    parts.push(
      `The user answered the questions of the last round. Record each answer where it belongs, such as in a decision that links to the question, and apply it to the page. Then look at what follows from it.\n${answers.join("\n")}`,
    );
  }
  if (last?.by === "fresh" && last.found.length > 0) {
    parts.push(
      `A fresh agent found this. Check it, and correct the page or ask the user:\n${last.found.map((f) => `- ${f}`).join("\n")}`,
    );
  }
  parts.push(
    `At the end, run the operation \`save-grilling-round\` with the page \`${page}\`, and then finish this task. List in \`found\` what was wrong or missing${role === "fresh" ? "" : ", also if you corrected it"}, and put the questions in \`questions\` instead of saving them yourself. If you found nothing, leave both empty. Atelier sends the next round.`,
  );
  return {
    action: "grill",
    phase,
    target: { kind: "page", id: page, label: title },
    message: parts.join("\n\n"),
    source: {
      kind: GRILLING_SOURCE,
      id: sourceIdOf(grilling, rounds.length + 1),
    },
    ...(agent ? { agent } : {}),
    metadata: { scope: "page", pageSlug: page, round: rounds.length + 1 },
  };
}

export const grillingTasks: TaskSourceHandler = {
  kind: GRILLING_SOURCE,
  collection: "grillings",
  withdrawnReason: "The grilling was stopped or started again.",
  needs: (sourceId, records) => {
    const found = roundOf(sourceId, records);
    const by =
      found &&
      (found.grilling.rounds[found.round - 1]?.by ?? nextRole(found.grilling));
    return {
      capability: by === "fresh" ? "review" : "reason",
      dependencies: [],
    };
  },
  wantsResult: (sourceId, records) => {
    const found = roundOf(sourceId, records);
    if (!found) return false;
    const { status, reason, rounds } = found.grilling;
    return (
      found.round <= rounds.length ||
      status === "running" ||
      // The user can send a round again that an agent did not finish.
      reason === "agent"
    );
  },
  saveResult: async (sourceId, result, { records, upsertRecord }) => {
    const found = roundOf(sourceId, records);
    if (!found || result.kind === "waiting" || result.kind === "ready") return;
    const { grilling, round } = found;
    if (round <= grilling.rounds.length || grilling.status !== "running") {
      return;
    }
    await upsertRecord("grillings", grilling.id, {
      ...grilling,
      status: "stopped",
      reason: "agent",
      finishedAt: result.at,
    });
  },
};

const conflict = (page: string, reason: string): OperationResult => ({
  checked: [],
  conflicts: [{ on: pageArtifactId(page), reason }],
});

/** Saves the grilling, together with new questions, and marks it as matching the page. */
async function save(
  ctx: OperationContext,
  grilling: Grilling,
  questions: readonly Question[] = [],
): Promise<OperationResult["conflicts"]> {
  const { records } = await ctx.read();
  const before = records.grillings?.find((r) => r.id === grilling.id);
  const { conflicts } = await ctx.applyChangeSet({
    records: [
      ...questions.map((q) => ({
        collection: "questions",
        id: q.id,
        data: q as unknown as Readonly<Record<string, unknown>>,
      })),
      {
        collection: "grillings",
        id: grilling.id,
        ...(before?.revision ? { revision: before.revision } : {}),
        data: grilling as unknown as Readonly<Record<string, unknown>>,
      },
    ],
  });
  if (conflicts.length === 0) {
    await ctx.align({
      [recordArtifactId("grillings", grilling.id)]: grilling.dependsOn,
    });
  }
  return conflicts;
}

/** Defines an operation whose input is checked with a schema. */
function define<T extends z.ZodType>(
  name: string,
  description: string,
  schema: T,
  output: z.ZodType,
  run: (input: z.infer<T>, ctx: OperationContext) => Promise<OperationResult>,
): Operation {
  return {
    name,
    description,
    input: z.toJSONSchema(schema, { io: "input" }) as JsonSchema,
    output: z.toJSONSchema(output) as JsonSchema,
    run: async (raw, ctx) => {
      const parsed = schema.safeParse(raw);
      if (!parsed.success) {
        throw new Error(
          `The input is not valid.\n${z.prettifyError(parsed.error)}`,
        );
      }
      return run(parsed.data, ctx);
    },
  };
}

const pageInput = z.string().min(1).describe("The slug of the page");
const sentOutput = z.object({
  sent: z.boolean().describe("Whether a task for the next round was sent"),
});

export const startGrilling = define(
  "start-grilling",
  "Starts to grill a page in rounds, until a fresh agent finds nothing. Use it only if the user asks for it.",
  z.strictObject({
    page: pageInput,
    repeat: z.boolean().default(true).describe("False for a single round"),
    maxRounds: z.number().int().min(1).max(20).default(DEFAULT_ROUNDS),
    note: z.string().optional().describe("What to look at"),
    agent: z.string().optional().describe("The agent that asks and corrects"),
    freshAgent: z
      .string()
      .optional()
      .describe("The agent that checks the page with fresh eyes"),
  }),
  sentOutput,
  async ({ page: slug, repeat, maxRounds, note, agent, freshAgent }, ctx) => {
    const { pages, records } = await ctx.read();
    const page = pages.find((p) => p.slug === slug);
    if (!page) return conflict(slug, "This page does not exist.");
    if (grillingOf(records, slug)?.status === "running") {
      return conflict(slug, "This page is being grilled already.");
    }
    const grilling: Grilling = {
      id: grillingIdOf(slug),
      page: slug,
      title: page.title,
      phase: page.phase,
      dependsOn: dependenciesOf(page, records),
      status: "running",
      repeat,
      maxRounds,
      ...(note?.trim() ? { note: note.trim() } : {}),
      ...(agent ? { agent } : {}),
      ...(freshAgent ? { freshAgent } : {}),
      startedAt: new Date().toISOString(),
      rounds: [],
    };
    const conflicts = await save(ctx, grilling);
    if (conflicts.length > 0) return { checked: [], conflicts };
    const sent = await ctx.sendTask(roundTask(grilling, records));
    return { checked: ["The page exists"], conflicts: [], data: { sent } };
  },
);

/** The steps of a plan are in a record next to its page. */
const dependenciesOf = (page: PageDocument, records: CollectionRecordsMap) => [
  pageArtifactId(page.slug),
  ...(page.docType === "executable-plan" && records.plan?.length ? [PLAN] : []),
];

export const saveGrillingRound = define(
  "save-grilling-round",
  "Saves what a round of a grilling found, and asks the user its questions. Then it sends the next round, unless it waits for answers or the grilling is finished.",
  z.strictObject({
    page: pageInput,
    summary: z
      .string()
      .trim()
      .min(1)
      .describe("What you did, in 1-3 sentences"),
    found: z
      .array(z.string().trim().min(1))
      .default([])
      .describe("What was wrong or missing, one entry for each"),
    questions: z
      .array(
        questionSchema
          .pick({
            id: true,
            title: true,
            prompt: true,
            kind: true,
            reversalCost: true,
            options: true,
          })
          .strict(),
      )
      .default([])
      .describe("Choices that only the user can make"),
  }),
  sentOutput.extend({
    status: z.enum(["running", "clear", "stopped"]),
    waitsFor: z.array(z.string()).describe("Questions without an answer"),
  }),
  async ({ page, summary, found, questions }, ctx) => {
    const { records } = await ctx.read();
    const before = grillingOf(records, page);
    if (!before || (before.status !== "running" && before.reason !== "agent")) {
      return conflict(page, "This page is not being grilled.");
    }
    if (openQuestions(before, records).length > 0) {
      return conflict(page, "The last round still waits for answers.");
    }
    const taken = questions.find((q) =>
      records.questions?.some((r) => r.id === q.id),
    );
    if (taken) {
      return conflict(page, `There already is a question "${taken.id}".`);
    }
    const at = new Date().toISOString();
    const round: GrillingRound = {
      by: nextRole(before),
      summary,
      found,
      questions: questions.map((q) => q.id),
      at,
    };
    const { reason: _reason, finishedAt: _finishedAt, ...rest } = before;
    const rounds = [...before.rounds, round];
    const end =
      round.by === "fresh" && found.length + questions.length === 0
        ? { status: "clear" as const }
        : !before.repeat
          ? { status: "stopped" as const, reason: "one-round" as const }
          : rounds.length >= before.maxRounds
            ? { status: "stopped" as const, reason: "limit" as const }
            : null;
    const grilling: Grilling = {
      ...rest,
      status: "running",
      rounds,
      ...(end ? { ...end, finishedAt: at } : {}),
    };
    const conflicts = await save(
      ctx,
      grilling,
      questions.map((q) => ({
        ...q,
        // Open choices are always there, also those about a plan.
        phase: "discuss",
        status: "open",
        createdAt: at,
      })) as unknown as readonly Question[],
    );
    if (conflicts.length > 0) return { checked: [], conflicts };
    const sent =
      !end &&
      questions.length === 0 &&
      (await ctx.sendTask(roundTask(grilling, records)));
    return {
      checked: ["The page is being grilled"],
      conflicts: [],
      data: { sent, status: grilling.status, waitsFor: round.questions },
    };
  },
);

export const continueGrilling = define(
  "continue-grilling",
  "Sends the next round of a grilling once all questions of the last one have an answer. The browser does this itself.",
  z.strictObject({ page: pageInput }),
  sentOutput,
  async ({ page }, ctx) => {
    const { records } = await ctx.read();
    const grilling = grillingOf(records, page);
    if (grilling?.status !== "running") {
      return conflict(page, "This page is not being grilled.");
    }
    const open = openQuestions(grilling, records);
    if (open.length > 0) {
      return conflict(page, `These have no answer yet: ${open.join(", ")}`);
    }
    const sent = await ctx.sendTask(roundTask(grilling, records));
    return {
      checked: ["All questions are answered"],
      conflicts: [],
      data: { sent },
    };
  },
);

export const stopGrilling = define(
  "stop-grilling",
  "Stops the grilling of a page. What was found and corrected stays.",
  z.strictObject({ page: pageInput }),
  z.object({}),
  async ({ page }, ctx) => {
    const { records } = await ctx.read();
    const grilling = grillingOf(records, page);
    if (grilling?.status !== "running") {
      return conflict(page, "This page is not being grilled.");
    }
    const conflicts = await save(ctx, {
      ...grilling,
      status: "stopped",
      reason: "user",
      finishedAt: new Date().toISOString(),
    });
    return { checked: ["The page is being grilled"], conflicts };
  },
);

export const GRILLING_OPERATIONS: readonly Operation[] = [
  startGrilling,
  saveGrillingRound,
  continueGrilling,
  stopGrilling,
];
