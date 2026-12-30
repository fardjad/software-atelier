import type { TaskOriginHandler } from "../../../../../model/index.ts";
import { grillingOrigin, roundOf } from "../../../model/grilling/index.ts";

export const grillingTasks: TaskOriginHandler = {
  ...grillingOrigin,
  saveResult: async (originId, result, { records, upsertRecord }) => {
    const found = roundOf(originId, records);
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
