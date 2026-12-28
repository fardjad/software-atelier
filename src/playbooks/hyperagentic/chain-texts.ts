/** What a chain says about itself, in the list, on its pages, and in the sidebar. */
import type { ChainGapKind, ProblemChain } from "./chains.ts";

const GAP_TEXTS: Readonly<Record<ChainGapKind, string>> = {
  "not-described": "Problem not described yet",
  "no-discussion": "No discussion yet",
  drifted: "A page is drifted",
  "open-question": "Open question",
  "to-accept": "Decision to accept",
  "no-decision": "No accepted decision yet",
  "model-unknown": "Not said if it needs a model",
  "no-model": "No model yet",
  "no-step": "No steps in the plan yet",
  "step-not-done": "Steps not done",
};

const count = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

/** What is missing first in a chain. Null if it is finished. */
export function gapText({
  gap,
  questions,
  decisions,
  steps,
}: ProblemChain): string | null {
  if (!gap) return null;
  switch (gap.kind) {
    case "open-question":
      return count(questions.length, "open question", "open questions");
    case "to-accept":
      return count(
        decisions.filter((d) => d.status === "proposed").length,
        "decision to accept",
        "decisions to accept",
      );
    case "step-not-done": {
      const done = steps.filter((s) => s.status === "done").length;
      return `${done} of ${count(steps.length, "step", "steps")} done`;
    }
    default:
      return GAP_TEXTS[gap.kind];
  }
}
