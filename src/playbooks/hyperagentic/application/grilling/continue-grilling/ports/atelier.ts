import type { Atelier } from "../../../../../../application/index.ts";

export type ResumeGrillingAtelier = Pick<
  Atelier,
  "getSnapshot" | "runOperation"
>;
