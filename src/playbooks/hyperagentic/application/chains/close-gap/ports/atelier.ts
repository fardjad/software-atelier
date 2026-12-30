import type { Atelier } from "../../../../../../application/index.ts";

export type CloseGapAtelier = Pick<
  Atelier,
  | "runExclusive"
  | "getSnapshot"
  | "listUnfinishedOrigins"
  | "updateInitiative"
  | "emitSignal"
>;
