import { z } from "zod";
import {
  type Question,
  questionSchema,
} from "../../../model/decisions/index.ts";
import {
  endOf,
  type Grilling,
  type GrillingRound,
  grillingOf,
  nextPart,
  openQuestions,
  roundTask,
} from "../../../model/grilling/index.ts";
import { roundChanges, startingRound } from "../grilling-changes.ts";
import {
  conflict,
  define,
  pageInput,
  save,
  sentOutput,
} from "../round-operation.ts";
import type { SaveRoundContext } from "./ports/context.ts";

export const saveGrillingRound = define(
  "save-grilling-round",
  { permission: "write", saves: ["grillings", "questions"] },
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
    minor: z
      .array(z.string().trim().min(1))
      .default([])
      .describe(
        "Small points that lead nobody who follows the page to a wrong result",
      ),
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
  async ({ page, summary, found, minor, questions }, ctx: SaveRoundContext) => {
    const snapshot = await ctx.read();
    const { records } = snapshot;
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
    const changes = roundChanges(before, snapshot);
    const round: GrillingRound = {
      by: nextPart(before),
      summary,
      found,
      ...(minor.length > 0 ? { minor } : {}),
      questions: questions.map((q) => q.id),
      at,
      ...(changes ? { changes } : {}),
    };
    const {
      reason: _reason,
      finishedAt: _finishedAt,
      start: _start,
      ...rest
    } = before;
    const rounds = [...before.rounds, round];
    const next: Grilling = { ...rest, status: "running", rounds };
    const end = endOf(next);
    // With questions, the next round is sent after the answers, and starts from what is there then.
    const goesOn = !end && questions.length === 0;
    const grilling = end
      ? { ...next, ...end, finishedAt: at }
      : goesOn
        ? startingRound(next, snapshot)
        : next;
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
      goesOn &&
      (await ctx.sendTask(
        roundTask(grilling, records),
        roundTask(before, records).origin,
      ));
    return {
      checked: ["The page is being grilled"],
      conflicts: [],
      data: { sent, status: grilling.status, waitsFor: round.questions },
    };
  },
);
