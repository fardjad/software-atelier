/** Says for each page if it is open, aligned, or settled. */
import {
  type AlignmentEvalContext,
  isUnwritten,
  type PageState,
  pageArtifactId,
} from "../../model/index.ts";
import {
  artifactsOf,
  chainPages,
  chainsOf,
  type ProblemChain,
  stepsForPage,
} from "./chains.ts";
import type { ExecutablePlan, PlanStep } from "./schemas.ts";

const FROM_LEAST_ADVANCED: readonly PageState[] = [
  "open",
  "aligned",
  "settled",
];

const stateOfChain = ({ gap }: ProblemChain): PageState => {
  if (!gap) return "settled";
  return gap.kind === "step-not-done" ? "aligned" : "open";
};

const areDone = (steps: readonly PlanStep[]): boolean =>
  steps.every((s) => s.status === "done");

export function evaluatePageStates(
  ctx: AlignmentEvalContext,
): Readonly<Record<string, PageState>> {
  const { pages, records, drift, iterations, playbook } = ctx;
  const templates = playbook?.templates ?? [];
  const drifted = new Set(
    drift.nodes.filter((n) => n.drifted).map((n) => n.id),
  );
  const state = { pages, records, drift, iterations, templates };
  const chains = chainsOf(state).map((chain) => ({
    slugs: new Set(chainPages(chain).map((p) => p.slug)),
    state: stateOfChain(chain),
  }));

  return Object.fromEntries(
    pages.map((page): [string, PageState] => {
      const { slug } = page;
      if (drifted.has(pageArtifactId(slug)) || isUnwritten(page, templates)) {
        return [slug, "open"];
      }
      if (page.pageType === "executable-plan") {
        return [slug, stateOfPlanPage(ctx)];
      }
      const inChains = chains
        .filter((c) => c.slugs.has(slug))
        .map((c) => c.state);
      if (inChains.length > 0) {
        const least = FROM_LEAST_ADVANCED.find((s) => inChains.includes(s));
        return [slug, least ?? "open"];
      }
      const steps = stepsForPage(slug, state);
      if (steps.length === 0) return [slug, "open"];
      return [slug, areDone(steps) ? "settled" : "aligned"];
    }),
  );
}

function stateOfPlanPage({
  records,
  iterations,
  recordedMeasureIds,
}: AlignmentEvalContext): PageState {
  const plan = records.plan?.[0]?.data as unknown as ExecutablePlan | undefined;
  const steps = plan?.steps ?? [];
  // Older versions moved steps only together with the page of the plan, and listed none of them.
  const listed = new Set(
    iterations
      .map(artifactsOf)
      .flatMap(({ chains = [], pageSteps = {} }) => [
        ...chains.flatMap((c) => c.steps.map((s) => s.id)),
        ...Object.values(pageSteps).flat(),
      ]),
  );
  const ownArchived = (plan?.archivedSteps ?? []).filter(
    (s) => !s.planInIteration && (!s.inIteration || listed.has(s.id)),
  );
  if (steps.length === 0 && ownArchived.length === 0) return "open";
  const isMeasured = (plan?.measures ?? []).every((m) =>
    recordedMeasureIds.includes(m.id),
  );
  return areDone(steps) && isMeasured ? "settled" : "aligned";
}
