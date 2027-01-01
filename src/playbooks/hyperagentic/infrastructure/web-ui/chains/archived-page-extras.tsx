import type { PlaybookViewsSpec } from "../../../../../client.ts";
import {
  archivedGoals,
  earlierPlanIn,
  earlierStepsFor,
} from "../../../model/chains/index.ts";
import { MeasureFacts } from "../impact/measure-facts.tsx";
import { ArchivedPlan } from "../plans/archived-plan.tsx";

/** What an iteration has of a page besides its text: its measures, or its plan. */
export const iterationPageExtras: NonNullable<
  PlaybookViewsSpec["iterationPageExtras"]
> = ({ iteration, page }) => {
  const plan =
    page.pageType === "executable-plan" ? earlierPlanIn(iteration) : undefined;
  if (plan) return <ArchivedPlan plan={plan} />;
  const goals = archivedGoals(iteration).filter(
    (g) => g.measure.page === page.slug,
  );
  if (goals.length === 0) return null;
  return (
    <section aria-labelledby="archived-measures" className="space-y-3">
      <h3 id="archived-measures" className="text-sm font-bold">
        Measures
      </h3>
      <ul className="space-y-3">
        {goals.map((goal) => {
          const titleId = `archived-${goal.measure.id}`;
          return (
            <li key={goal.measure.id}>
              <article
                aria-labelledby={titleId}
                data-atelier-component="archived-measure"
                className="at-surface space-y-2.5 border p-4"
              >
                <MeasureFacts goal={goal} titleId={titleId} />
              </article>
            </li>
          );
        })}
      </ul>
    </section>
  );
};

/** Says that a plan does not come back with its pages. */
export const unarchiveNote: NonNullable<PlaybookViewsSpec["unarchiveNote"]> = ({
  groups,
  iterations,
}) => {
  const steps = groups.flatMap((group) => {
    const from = iterations.find((it) => it.id === group.iteration);
    return from
      ? earlierStepsFor(group, from).map((step) => ({
          step,
          from: from.number,
        }))
      : [];
  });
  if (steps.length === 0) return null;
  const numbers = [...new Set(steps.map((s) => `#${s.from}`))];
  const isOpen = steps.some(({ step }) => step.status !== "done");
  return (
    <p>
      The plan stays in {numbers.length === 1 ? "iteration" : "iterations"}{" "}
      {numbers.join(" and ")}, and the pages link to it. Finished steps still
      count until somebody changes a page.
      {isOpen && " Steps that were not done have to be planned again."}
    </p>
  );
};
