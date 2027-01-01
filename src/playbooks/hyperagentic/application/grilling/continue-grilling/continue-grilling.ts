import { z } from "zod";
import {
  grillingOf,
  openQuestions,
  roundTask,
} from "../../../model/grilling/index.ts";
import { startingRound } from "../grilling-changes.ts";
import {
  conflict,
  define,
  pageInput,
  save,
  sentOutput,
} from "../round-operation.ts";
import type { ContinueGrillingContext } from "./ports/context.ts";

export const continueGrilling = define(
  "continue-grilling",
  { permission: "send-work", saves: ["grillings", "questions"] },
  "Sends the next round of a grilling once all questions of the last one have an answer. The browser does this itself.",
  z.strictObject({ page: pageInput }),
  sentOutput,
  async ({ page }, ctx: ContinueGrillingContext) => {
    const snapshot = await ctx.read();
    const { records } = snapshot;
    const before = grillingOf(records, page);
    if (before?.status !== "running") {
      return conflict(page, "This page is not being grilled.");
    }
    const open = openQuestions(before, records);
    if (open.length > 0) {
      return conflict(page, `These have no answer yet: ${open.join(", ")}`);
    }
    const grilling = startingRound(before, snapshot);
    if (grilling !== before) {
      const conflicts = await save(ctx, grilling);
      if (conflicts.length > 0) return { checked: [], conflicts };
    }
    const sent = await ctx.sendTask(roundTask(grilling, records));
    return {
      checked: ["All questions are answered"],
      conflicts: [],
      data: { sent },
    };
  },
);
