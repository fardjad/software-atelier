import type {
  RecordDeleteContext,
  RecordSaveContext,
} from "../../../../model/index.ts";
import { archivedPlanWork, artifactsOf, checkChain } from "../chains/index.ts";
import { checkDecisionSave, checkQuestionSave } from "../decisions/index.ts";
import { checkPlan, checkPlanDelete } from "../plans/index.ts";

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
    case "plan":
      return checkPlan(ctx, archivedPlanWork(iterations));
    default:
      return ctx.data;
  }
}

export const checkRecordDelete = (ctx: RecordDeleteContext): void => {
  if (ctx.collection === "plan")
    checkPlanDelete(ctx, archivedPlanWork(ctx.iterations));
};
