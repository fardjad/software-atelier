import type { RecordSaveContext } from "../../../../model/index.ts";
import { chainIdOf } from "./schemas.ts";

/** Two records for one problem could disagree about it, so the id follows from the problem. */
export function checkChain({
  id,
  data,
}: RecordSaveContext): RecordSaveContext["data"] {
  const expected = chainIdOf(String(data.problem));
  if (id !== expected || data.id !== expected) {
    throw new Error(
      `The record for the problem "${data.problem}" needs the id "${expected}".`,
    );
  }
  return data;
}
