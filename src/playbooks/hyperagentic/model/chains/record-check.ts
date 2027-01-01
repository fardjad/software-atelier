import type { RecordSaveContext } from "../../../../model/index.ts";
import { type Chain, chainIdOf } from "./schemas.ts";

/** Two records for one problem could disagree about it, so the id follows from the problem. */
export function checkChain({
  id,
  data,
  previous,
  actor,
}: RecordSaveContext): RecordSaveContext["data"] {
  const expected = chainIdOf(String(data.problem));
  if (id !== expected || data.id !== expected) {
    throw new Error(
      `The record for the problem "${data.problem}" needs the id "${expected}".`,
    );
  }
  const { needsImpactBy: _claimed, ...rest } = data as unknown as Chain;
  if (rest.needsImpact === undefined) return { ...rest };
  const before = previous?.data as unknown as Chain | undefined;
  const by =
    before?.needsImpact === rest.needsImpact ? before.needsImpactBy : actor;
  return { ...rest, ...(by ? { needsImpactBy: by } : {}) };
}
