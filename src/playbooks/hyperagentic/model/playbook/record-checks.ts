import type {
  RecordDeleteContext,
  RecordSaveContext,
} from "../../../../model/index.ts";
import { archivedPlanWork, artifactsOf, checkChain } from "../chains/index.ts";
import {
  checkDecisionDelete,
  checkDecisionSave,
  checkQuestionSave,
} from "../decisions/index.ts";
import { withGrillingActors } from "../grilling/index.ts";
import { checkMeasure } from "../impact/index.ts";
import { checkPlan, checkPlanDelete, withPlanActors } from "../plans/index.ts";

export function checkRecord(ctx: RecordSaveContext): RecordSaveContext["data"] {
  const { id, iterations } = ctx;
  switch (ctx.collection) {
    case "decisions":
      return checkDecisionSave(ctx, () =>
        iterations.some((it) =>
          artifactsOf(it).chains?.some((c) =>
            c.decisions.some((d) => d.id === id),
          ),
        ),
      );
    case "questions":
      return checkQuestionSave(ctx, () =>
        iterations.some((it) => artifactsOf(it).openQuestions?.includes(id)),
      );
    case "chains":
      return checkChain(ctx);
    case "measures":
      return checkMeasure(ctx, () =>
        iterations.some((it) =>
          artifactsOf(it).measures?.some((m) => m.id === id),
        ),
      );
    case "plan":
      return withPlanActors(
        checkPlan(ctx, archivedPlanWork(iterations)),
        ctx.previous,
        ctx.actor,
      );
    case "grillings":
      return withGrillingActors(ctx.data, ctx.previous, ctx.actor);
    default:
      return ctx.data;
  }
}

export const checkRecordDelete = (ctx: RecordDeleteContext): void => {
  checkDecisionDelete(ctx);
  if (ctx.collection === "plan")
    checkPlanDelete(ctx, archivedPlanWork(ctx.iterations));
};
