import { z } from "zod";
import { grillingOf } from "../../../model/grilling/index.ts";
import { conflict, define, pageInput, save } from "../round-operation.ts";
import type { StopGrillingContext } from "./ports/context.ts";

export const stopGrilling = define(
  "stop-grilling",
  { permission: "write", saves: ["grillings", "questions"] },
  "Stops the grilling of a page. What was found and corrected stays.",
  z.strictObject({ page: pageInput }),
  z.object({}),
  async ({ page }, ctx: StopGrillingContext) => {
    const { records } = await ctx.read();
    const grilling = grillingOf(records, page);
    if (grilling?.status !== "running") {
      return conflict(page, "This page is not being grilled.");
    }
    const { start: _start, ...rest } = grilling;
    const conflicts = await save(ctx, {
      ...rest,
      status: "stopped",
      reason: "user",
      finishedAt: new Date().toISOString(),
    });
    return { checked: ["The page is being grilled"], conflicts };
  },
);
