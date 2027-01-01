import type { RecordSaveContext } from "../../../../model/index.ts";
import { pagesOfChain } from "./chains.ts";
import { earlierWorkOf, saidNow } from "./earlier-plans.ts";
import { type Chain, chainIdOf, type NoNewSteps } from "./schemas.ts";

/** Two records for one problem could disagree about it, so the id follows from the problem. */
export function checkChain(ctx: RecordSaveContext): RecordSaveContext["data"] {
  const { id, data, previous, actor } = ctx;
  const expected = chainIdOf(String(data.problem));
  if (id !== expected || data.id !== expected) {
    throw new Error(
      `The record for the problem "${data.problem}" needs the id "${expected}".`,
    );
  }
  const {
    needsImpactBy: _claimed,
    cameBackAt: _when,
    noNewSteps,
    ...rest
  } = data as unknown as Omit<Chain, "noNewSteps"> & {
    readonly noNewSteps?: NoNewSteps | boolean;
  };
  const before = previous?.data as unknown as Chain | undefined;
  const by =
    before?.needsImpact === rest.needsImpact ? before?.needsImpactBy : actor;
  return {
    ...rest,
    ...(rest.needsImpact !== undefined && by ? { needsImpactBy: by } : {}),
    ...(before?.cameBackAt ? { cameBackAt: before.cameBackAt } : {}),
    ...(noNewSteps
      ? { noNewSteps: noNewStepsOf(noNewSteps, before, ctx) }
      : {}),
  };
}

/** Somebody who sends back what the record has changes nothing. Otherwise, they say it now. */
function noNewStepsOf(
  sent: NoNewSteps | true,
  before: Chain | undefined,
  { data, pages, iterations, records, actor }: RecordSaveContext,
): NoNewSteps {
  const old = before?.noNewSteps;
  if (old && sent !== true && sent.at === old.at) return old;
  const problem = String(data.problem);
  if (earlierWorkOf(problem, { iterations, records }).length === 0) {
    throw new Error(
      `\`noNewSteps\` is only for a chain that came back from an iteration with its steps, and "${problem}" did not. If it needs no work at all, save a decision with \`noWork\`.`,
    );
  }
  return {
    at: new Date().toISOString(),
    ...(actor ? { by: actor } : {}),
    said: saidNow(pagesOfChain(problem, pages)),
  };
}
