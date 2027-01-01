import type { TaskOriginHandler } from "../../../../model/index.ts";
import {
  hasPrompt,
  type Measure,
  measureOrigin,
  measureTask,
} from "../impact/index.ts";
import { type ChainState, chainsOf } from "./chains.ts";

/**
 * The measures that can say something new once a step is done. Their page waits for the steps of
 * all its problems. One that waits for its day, and one without a prompt, is left out.
 */
function measuresAfterStep(
  step: string,
  state: Pick<ChainState, "pages" | "records" | "iterations">,
): readonly Measure[] {
  const chains = chainsOf({ ...state, drift: { nodes: [] }, templates: [] });
  const isDone = (page: string) =>
    chains
      .filter((c) => c.impacts.some((p) => p.slug === page))
      .every((c) => c.steps.every((s) => s.status === "done"));
  const found = chains
    .filter((c) => c.steps.some((s) => s.id === step))
    .flatMap((c) => c.goals)
    .filter(({ state, measure }) => state !== "waits" && hasPrompt(measure))
    .map(({ measure }) => measure)
    .filter((m) => isDone(m.page));
  return [...new Map(found.map((m) => [m.id, m])).values()];
}

/** The last step of a chain starts an update of its impact pages. */
export const updateAfterStep: NonNullable<TaskOriginHandler["afterTask"]> = (
  stepId,
  { isBusy, ...state },
) =>
  measuresAfterStep(stepId, state)
    .filter((m) => !isBusy(measureOrigin(m)))
    .map((m) => ({ ...measureTask(m), askedBy: m.askedBy ?? [] }));
