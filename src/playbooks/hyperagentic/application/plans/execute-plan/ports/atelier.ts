import type { Atelier } from "../../../../../../application/index.ts";

export type ExecutePlanAtelier = Pick<
  Atelier,
  | "runExclusive"
  | "getRecord"
  | "emitSignal"
  | "findOpenSeries"
  | "listUnfinishedOrigins"
  | "upsertRecord"
>;

/** The plan was sent; its grillings no longer mark what they changed. */
export interface GrillingMarks {
  markPlanAsExecuted(): Promise<void>;
}
