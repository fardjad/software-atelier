import type { Atelier } from "../../../../../../application/index.ts";

export type EditPlanAtelier = Pick<
  Atelier,
  "runExclusive" | "getRecord" | "getSnapshot" | "upsertRecord"
>;
