import type {
  ChainGap,
  ChainGapKind,
  ChainPart,
  ProblemChain,
} from "./chains.ts";

/** What a chain says about itself, in the list, on its pages, and in the sidebar. */

export const PART_LABELS: Readonly<Record<ChainPart, string>> = {
  problem: "Problem",
  discuss: "Discuss",
  model: "Model",
  plan: "Plan",
  impact: "Impact",
};

const GAP_TEXTS: Readonly<Record<ChainGapKind, string>> = {
  "not-described": "Problem not described yet",
  "no-discussion": "No discussion yet",
  drifted: "A page is drifted",
  "open-question": "Open question",
  "to-accept": "Decision to accept",
  "no-decision": "No accepted decision yet",
  "model-unknown": "Not said if it needs a model",
  "no-model": "No model yet",
  "impact-unknown": "Not said if it needs an impact page",
  "no-impact": "No impact page with a measure yet",
  "no-step": "No steps in the plan yet",
  "changed-since-plan": "Changed since its last plan",
  "step-not-done": "Steps not done",
  "not-measured": "Measures without a result",
  "goal-not-met": "Goals not met",
};

const count = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

const stepsText = ({ steps }: ProblemChain): string => {
  const done = steps.filter((s) => s.status === "done").length;
  return `${done} of ${count(steps.length, "step", "steps")} done`;
};

function textOf(chain: ProblemChain, { kind, part }: ChainGap): string {
  switch (kind) {
    case "open-question": {
      const open = chain.gaps.filter((g) => g.kind === kind && g.part === part);
      return count(open.length, "open question", "open questions");
    }
    case "to-accept": {
      const open = chain.gaps.filter((g) => g.kind === kind);
      return count(open.length, "decision to accept", "decisions to accept");
    }
    case "step-not-done":
      return stepsText(chain);
    case "not-measured":
    case "goal-not-met": {
      const missing = chain.gaps.filter((g) => g.kind === kind).length;
      const all = chain.goals.length;
      return kind === "not-measured"
        ? `${missing} of ${count(all, "measure", "measures")} without a result`
        : `${missing} of ${count(all, "goal", "goals")} not met`;
    }
    default:
      return GAP_TEXTS[kind];
  }
}

/** What is missing first in a chain. Null if it is finished. */
export const gapText = (chain: ProblemChain): string | null =>
  chain.gap && textOf(chain, chain.gap);

/** Everything that is missing in a chain, in the order in which somebody closes it. */
export const missingIn = (chain: ProblemChain): readonly string[] => [
  ...new Set(chain.gaps.map((gap) => textOf(chain, gap))),
];

/** How far a part of a chain is, in a few words. */
export function partText(chain: ProblemChain, part: ChainPart): string {
  const gap = chain.gaps.find((g) => g.part === part);
  if (part === "plan" && chain.noWork) {
    const open = gap && chain.steps.length > 0 ? `, ${stepsText(chain)}` : "";
    return `Decided: no work${open}`;
  }
  if (gap) return textOf(chain, gap);
  switch (part) {
    case "problem":
      return "Described";
    case "discuss":
      return "Decided";
    case "model":
      return chain.parts.model === "done" ? "Modeled" : "Not needed";
    case "plan": {
      const last = chain.earlier.at(-1);
      return last && chain.steps.length === 0
        ? `Done in iteration #${last.iteration.number}`
        : stepsText(chain);
    }
    case "impact":
      return chain.parts.impact === "done" && !chain.noWork
        ? "Goals met"
        : "Not needed";
  }
}
