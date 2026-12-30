import type { Atelier } from "../../../../../../application/index.ts";

export type RecordMeasuresAtelier = Pick<
  Atelier,
  "runExclusive" | "getSnapshot" | "getRecord" | "upsertRecord" | "deleteRecord"
>;
