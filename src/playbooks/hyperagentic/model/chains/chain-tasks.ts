import type {
  NewTask,
  Page,
  TaskOriginHandler,
} from "../../../../model/index.ts";
import { IMPACT_RULE } from "../impact/index.ts";
import { REVIEW_ORDER_RULE, STEP_SIZE_RULE } from "../plans/index.ts";
import { type ChainGapKind, chainPages, type ProblemChain } from "./chains.ts";
import { chainIdOf } from "./schemas.ts";

/** The work that closes a gap in the chain of a problem, for an agent. */

export const CHAIN_GAP_ORIGIN = "chain-gap";

/** What the button says that gives this gap to an agent. Other gaps are for the user. */
const TASK_LABELS: Partial<Record<ChainGapKind, string>> = {
  "no-discussion": "Start the discussion",
  "no-decision": "Prepare the decision",
  "no-model": "Create the model",
  "no-impact": "Write the impact page",
  "no-step": "Add steps to the plan",
};

/** Null if no agent can close the first gap. */
export function gapTaskLabel({ gap, noWork }: ProblemChain): string | null {
  if (gap?.kind === "step-not-done" && noWork) return "Take it out of the plan";
  return (gap && TASK_LABELS[gap.kind]) ?? null;
}

export const gapOriginId = ({ problem, gap }: ProblemChain): string =>
  `${problem.slug}:${gap?.kind}`;

/** The phase in which the task creates a page. The sidebar has to show it. */
export const gapPhase = ({ gap }: ProblemChain): string => {
  if (gap?.kind === "no-model") return "model";
  if (gap?.kind === "no-impact") return "impact";
  return gap?.kind === "no-step" || gap?.kind === "step-not-done"
    ? "plan"
    : "discuss";
};

const listOf = (slugs: readonly string[]) =>
  slugs.map((slug) => `\`${slug}\``).join(", ");

function messageOf(
  chain: ProblemChain,
  all: readonly ProblemChain[],
  pages: readonly Page[],
): string | null {
  const { problem, gap, discussions, steps, noWork } = chain;
  const { slug } = problem;
  const about = `the problem "${problem.title}" (page \`${slug}\`)`;
  const talks = listOf(discussions.map((p) => p.slug));
  const write = (phase: string) =>
    gap?.about
      ? `Write the page \`${gap.about}\`, which nobody has written yet`
      : `Create a page in the phase \`${phase}\``;

  switch (gap?.kind) {
    case "no-discussion":
      return `Start the discussion of ${about}. ${write("discuss")}, with the options, what speaks for and against each of them, and what you recommend. Its \`dependsOn\` has to contain \`${slug}\`, because this link makes it part of the chain of the problem. A link in the text is not enough. Save what the user has to decide as questions, and show each one on the page with its placeholder, \`[[hyperagentic:question:<id>]]\`. Do not decide anything yourself. Then say if the problem needs a model, which means a page with its terms, its flow, or its structure before somebody can build it, and if it needs an impact page, which says what should get better and how to measure it. A small problem, such as a wrong label, needs neither. Save both in the record \`${chainIdOf(slug)}\` of \`chains\` with \`problem: "${slug}"\`, \`needsModel\`, and \`needsImpact\`.`;
    case "no-decision":
      return `Prepare the decision about ${about}. It is discussed on ${talks}, but no decision about it is accepted. If something is still unclear, save it as a question with a recommendation, and show it on that page. Otherwise save a decision with the status \`proposed\` and \`problems: ["${slug}"]\`, because this field makes it part of the chain. Only the user accepts it. If the user already decided it, link to what they said with \`approval\`. If an accepted decision is about this problem and only lacks the field, add the problem to its \`problems\`. If they want no work for the problem, set \`noWork: true\` in the decision.`;
    case "no-model": {
      const isShared = discussions.some((d) =>
        all.some((c) => c !== chain && c.discussions.includes(d)),
      );
      return `Create the model for ${about}. ${write("model")}, with the terms, the flow, or the structure that the accepted decisions need, as a diagram where that is clearer. Its \`dependsOn\` has to contain the discussion that it follows from (${talks})${isShared ? ` and also \`${slug}\`, because other problems share this discussion` : ""}. If the work turns out to need no model, do not create one. Say so in your result, so that the user can choose it in the list of chains.`;
    }
    case "no-impact":
      return `Write the impact page for ${about}. ${gap.about ? `Use the page \`${gap.about}\`, which has no measure yet or which nobody has written` : "Create a page in the phase `impact` with the type `impact`"}. Say what should get better and how it was before, and add at least one measure. ${IMPACT_RULE} If you cannot tell what the user wants to reach, ask with a question that recommends a goal. If nothing about it can be measured, create no page. Say so in your result, so that the user can choose it in the list of chains.`;
    case "no-step": {
      const hasPage = pages.some((p) => p.pageType === "executable-plan");
      const plan = hasPage
        ? "Add them to the plan, and leave its other steps, its title, its intent, and its checks as they are. Read the plan again right before you save it, because other agents can change it too."
        : "There is no page of the plan. Create one in the phase `plan` with the type `executable-plan`, and write the plan anew. The record can still have the title, the intent, and the checks of the last plan. Replace all of them.";
      return `Plan the work for ${about}. Write the steps that carry out its accepted decisions${chain.models.length > 0 ? ` and its model (${listOf(chain.models.map((p) => p.slug))})` : ""}. Each step needs a new id, a role, what has to be true when it is done, and \`carriesOut: ["${slug}"]\`, because this field makes it part of the chain. ${plan} A plan with risky or larger code changes also needs a step with the role \`hyperagentic.reviewer\` after them. ${REVIEW_ORDER_RULE} ${STEP_SIZE_RULE}`;
    }
    case "step-not-done": {
      if (!noWork) return null;
      const withWork = new Set(
        all
          .filter((c) => c !== chain && !c.noWork)
          .flatMap((c) => chainPages(c).map((p) => p.slug)),
      );
      const own = chainPages(chain)
        .map((p) => p.slug)
        .filter((s) => !withWork.has(s));
      const open = steps.filter((s) => s.status !== "done").map((s) => s.id);
      return `Take ${about} out of the plan. The user decided that it needs no work, but these steps are still open: ${listOf(open)}. Remove ${listOf(own)} from the \`carriesOut\` of each open step. If a step then carries out nothing, remove it from the plan, together with the reviews that only check removed steps, and take the removed steps out of the \`dependsOn\` of the reviews that stay. Keep a step that other work needs, directly or through its reviews, because that work could never start without it. Do not change finished steps, and leave the rest of the plan as it is.`;
    }
    default:
      return null;
  }
}

/** Null if the first gap is nothing that an agent can close. */
export function gapTask(
  chain: ProblemChain,
  all: readonly ProblemChain[],
  pages: readonly Page[],
  agent?: string,
): NewTask | null {
  const message = messageOf(chain, all, pages);
  if (!message) return null;
  const { slug, title } = chain.problem;
  return {
    action: "close-gap",
    phase: gapPhase(chain),
    target: { kind: "page", id: slug, label: title },
    message,
    origin: { kind: CHAIN_GAP_ORIGIN, id: gapOriginId(chain) },
    ...(agent ? { chosenAgent: agent } : {}),
  };
}

/**
 * Keeps two agents from closing the same gap. The gap can close while the agent still works, so
 * its result is always wanted.
 */
export const chainGapTasks: TaskOriginHandler = {
  kind: CHAIN_GAP_ORIGIN,
  wantsResult: () => true,
  saveResult: async () => {},
};
