import {
  type AlignmentEvalContext,
  isUnwritten,
  type PageGrouping,
  type PageState,
  pageArtifactId,
} from "../../../../model/index.ts";
import type { ExecutablePlan, PlanStep } from "../plans/index.ts";
import { missingIn } from "./chain-texts.ts";
import {
  type ChainGapKind,
  type ChainState,
  chainPages,
  chainsOf,
  type ProblemChain,
  stepAnchor,
  stepFinder,
} from "./chains.ts";
import {
  earlierWorkOf,
  iterationOfPlanPage,
  planPageIn,
  saidNow,
  saysTheSame,
} from "./earlier-plans.ts";
import { artifactsOf } from "./iteration-artifacts.ts";

/** Says for each page if it is open, aligned, or settled. */

const FROM_LEAST_ADVANCED: readonly PageState[] = [
  "open",
  "aligned",
  "settled",
];

/** What is left when somebody has written and decided everything. The gaps are in order. */
const WHILE_ALIGNED: readonly ChainGapKind[] = [
  "step-not-done",
  "not-measured",
  "goal-not-met",
];

const stateOfChain = ({ gap }: ProblemChain): PageState => {
  if (!gap) return "settled";
  return WHILE_ALIGNED.includes(gap.kind) ? "aligned" : "open";
};

const areDone = (steps: readonly PlanStep[]): boolean =>
  steps.every((s) => s.status === "done");

const chainStateOf = ({
  playbook,
  ...ctx
}: AlignmentEvalContext): ChainState => ({
  ...ctx,
  templates: playbook?.templates ?? [],
});

const known = new WeakMap<
  AlignmentEvalContext["records"],
  {
    readonly ctx: AlignmentEvalContext;
    readonly chains: readonly ProblemChain[];
  }
>();

/** The chains of a snapshot. Every rule in this file asks for them, and nothing changes a snapshot. */
function chainsIn(ctx: AlignmentEvalContext): readonly ProblemChain[] {
  const before = known.get(ctx.records);
  if (
    before?.ctx.pages === ctx.pages &&
    before.ctx.drift === ctx.drift &&
    before.ctx.iterations === ctx.iterations &&
    before.ctx.playbook === ctx.playbook
  ) {
    return before.chains;
  }
  const chains = chainsOf(chainStateOf(ctx));
  known.set(ctx.records, { ctx, chains });
  return chains;
}

const planOf = ({
  records,
}: Pick<AlignmentEvalContext, "records">): ExecutablePlan | undefined =>
  records.plan?.[0]?.data as unknown as ExecutablePlan | undefined;

/** Each problem with its discussions, its models, and the steps that carry them out. */
export function groupByProblem(ctx: AlignmentEvalContext): PageGrouping {
  const planPage = planPageIn(ctx);
  return {
    label: "By problem",
    groups: chainsIn(ctx).map((chain) => {
      const missing = missingIn(chain);
      return {
        id: chain.problem.slug,
        pages: chainPages(chain).map((p) => p.slug),
        state: stateOfChain(chain),
        ...(missing.length > 0 ? { missing } : {}),
        links: chain.steps.map(({ id, title, status }) => ({
          id,
          title,
          done: status === "done",
          ...(planPage ? { page: planPage.slug, anchor: stepAnchor(id) } : {}),
        })),
      };
    }),
  };
}

/** Pages that are in no chain and that no step names. The page of a plan with open steps is not. */
export function pagesWithoutWork(ctx: AlignmentEvalContext): readonly string[] {
  const stepsFor = stepFinder(ctx);
  const inChains = new Set(
    chainsIn(ctx).flatMap((c) => chainPages(c).map((p) => p.slug)),
  );
  const openSteps = (planOf(ctx)?.steps ?? []).filter(
    (s) => s.status !== "done",
  );
  const planPage = planPageIn(ctx);
  return ctx.pages
    .filter((page) => {
      const { slug } = page;
      if (inChains.has(slug) || stepsFor(slug).length > 0) {
        return false;
      }
      return page === planPage
        ? openSteps.length === 0
        : !openSteps.some((s) => s.carriesOut?.includes(slug));
    })
    .map((p) => p.slug);
}

export function evaluatePageStates(
  ctx: AlignmentEvalContext,
): Readonly<Record<string, PageState>> {
  const { pages, drift } = ctx;
  const { templates } = chainStateOf(ctx);
  const stepsFor = stepFinder(ctx);
  const drifted = new Set(
    drift.nodes.filter((n) => n.drifted).map((n) => n.id),
  );
  const chains = chainsIn(ctx).map((chain) => ({
    slugs: new Set(chainPages(chain).map((p) => p.slug)),
    state: stateOfChain(chain),
  }));

  return Object.fromEntries(
    pages.map((page): [string, PageState] => {
      const { slug } = page;
      if (drifted.has(pageArtifactId(slug)) || isUnwritten(page, templates)) {
        return [slug, "open"];
      }
      if (iterationOfPlanPage(page, ctx.iterations)) return [slug, "settled"];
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
      const steps = stepsFor(slug);
      const earlier = earlierWorkOf(slug, ctx).at(-1);
      if (steps.length === 0) {
        const isDone =
          earlier &&
          areDone(earlier.steps) &&
          saysTheSame(earlier.said, saidNow([page]));
        return [slug, isDone ? "settled" : "open"];
      }
      return [slug, areDone(steps) ? "settled" : "aligned"];
    }),
  );
}

function stateOfPlanPage({
  records,
  iterations,
}: AlignmentEvalContext): PageState {
  const plan = planOf({ records });
  const steps = plan?.steps ?? [];
  // Older versions moved steps only together with the page of the plan, and listed none of them.
  const listed = new Set(
    iterations
      .map(artifactsOf)
      .flatMap(({ chains = [], pageSteps = {}, plan }) => [
        ...(plan?.steps ?? []).map((s) => s.id),
        ...chains.flatMap((c) => c.steps.map((s) => s.id)),
        ...Object.values(pageSteps).flat(),
      ]),
  );
  const ownArchived = (plan?.archivedSteps ?? []).filter(
    (s) => !s.planInIteration && (!s.inIteration || listed.has(s.id)),
  );
  if (steps.length === 0 && ownArchived.length === 0) return "open";
  return areDone(steps) ? "settled" : "aligned";
}
