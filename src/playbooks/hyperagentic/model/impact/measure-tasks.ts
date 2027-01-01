import {
  type NewTask,
  recordArtifactId,
  type Task,
  type TaskOriginHandler,
} from "../../../../model/index.ts";
import { MEASURES, measureOf } from "./measures.ts";
import { goalText } from "./results.ts";
import type { Measure } from "./schemas.ts";

/** The work that finds a new result of a measure, for an agent. */

export const MEASURE_ACTION = "measure";
export const MEASURE_ORIGIN = "measure";

/** Measures with a prompt. For the others, somebody has to enter the result. */
export const hasPrompt = ({ prompt }: Measure): boolean =>
  Boolean(prompt?.trim());

export const measureOrigin = ({ id }: Pick<Measure, "id">) => ({
  kind: MEASURE_ORIGIN,
  id,
});

export const measureArtifact = ({ id }: Pick<Measure, "id">): string =>
  recordArtifactId(MEASURES, id);

/** What `record-result` expects for a goal. */
export const resultForm = ({ id, goal }: Pick<Measure, "id" | "goal">) => ({
  measure: id,
  ...(goal.kind === "number"
    ? { value: "<number>", ...(goal.unit ? { unit: goal.unit } : {}) }
    : { value: "<what you found>", met: "<true or false>" }),
  evidence: "<how you know it>",
});

export function measureTask(
  measure: Measure,
  agent = measure.agent,
): NewTask & { readonly origin: NonNullable<Task["origin"]> } {
  const { id, name, page, goal, prompt = "" } = measure;
  const form = JSON.stringify(resultForm(measure)).replace(
    /"<(number|true or false)>"/g,
    "<$1>",
  );
  return {
    action: MEASURE_ACTION,
    phase: "impact",
    target: {
      kind: "artifact",
      id,
      label: name,
      artifactId: measureArtifact(measure),
    },
    message: [
      `Find out "${name}", which the impact page \`${page}\` wants to know. The goal is: ${goalText(goal)}.`,
      `How to find it:\n${prompt.trim()}`,
      `Save what you found with the operation \`record-result\` and this input: \`${form}\`. Name in \`evidence\` what you saw and where, in one or two sentences. ${
        goal.kind === "number"
          ? "Atelier compares the number with the goal."
          : "Say in `met` if the goal is met, and why in `evidence`."
      } Also save a result that does not meet the goal.`,
      `If you cannot find it out, pass \`{"measure": "${id}", "reason": "<why not>"}\` instead. Never guess, and never change the goal or the project so that the result fits.`,
    ].join("\n\n"),
    origin: measureOrigin(measure),
    ...(agent ? { chosenAgent: agent } : {}),
  };
}

/** The agent saves the result itself. If it did not, its summary says why there is none. */
export const measureTasks: TaskOriginHandler = {
  kind: MEASURE_ORIGIN,
  collection: MEASURES,
  withdrawnReason: "The measure was deleted.",
  wantsResult: (id, records) => measureOf(records, id) !== undefined,
  saveResult: async (id, { kind, at, summary }, ctx) => {
    const ended = kind === "done" || kind === "failed" || kind === "skipped";
    const measure = measureOf(ctx.records, id);
    if (!ended || !measure || ctx.saved.includes(measureArtifact({ id }))) {
      return;
    }
    const reason = summary || "The task ended without a result.";
    await ctx.upsertRecord(MEASURES, id, {
      ...measure,
      lastTry: { at, reason },
    });
  },
};
