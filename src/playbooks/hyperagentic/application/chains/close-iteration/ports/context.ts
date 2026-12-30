import type { IterationCloseContext } from "../../../../../../model/index.ts";

export type CloseIterationContext = Pick<
  IterationCloseContext,
  | "pagesToArchive"
  | "copies"
  | "remainingPages"
  | "records"
  | "iterations"
  | "groups"
  | "playbook"
  | "upsertRecord"
  | "deleteRecord"
>;
