import type { Atelier } from "../../../../../../application/index.ts";

export type DecideAtelier = Pick<
  Atelier,
  "getRecord" | "getSnapshot" | "runExclusive" | "upsertRecord" | "runOperation"
>;
