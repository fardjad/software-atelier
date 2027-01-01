/** The plan of an iteration, to read. Nobody can execute or change it. */
import { Check, Circle } from "lucide-react";
import { InitiativeLink } from "../../../../../client.ts";
import type { Iteration } from "../../../../../model/index.ts";
import {
  type EarlierPlan,
  type EarlierWork,
  earlierPlanIn,
} from "../../../model/chains/index.ts";
import type { PlanStep } from "../../../model/plans/index.ts";
import { RecordText } from "../shared/RecordText.tsx";
import { StepResult } from "./plan-results.tsx";

const doneIn = (steps: readonly PlanStep[]): string =>
  `${steps.filter((s) => s.status === "done").length} of ${steps.length} ${steps.length === 1 ? "step" : "steps"} done`;

const planPathOf = ({ id }: Pick<Iteration, "id">): string =>
  `/iterations/${id}/phases/plan`;

export function ArchivedPlan({ plan }: { readonly plan: EarlierPlan }) {
  const { title, intent, steps } = plan;
  return (
    <section
      aria-label={title}
      data-atelier-component="archived-plan"
      className="at-surface space-y-3 border p-4 text-xs"
    >
      <div>
        <h4 className="text-sm font-semibold">{title}</h4>
        <p className="at-text-muted">{doneIn(steps)}</p>
      </div>
      {intent && <RecordText text={intent} size="xs" />}
      <ol className="space-y-2">
        {steps.map((step) => {
          const isDone = step.status === "done";
          const Icon = isDone ? Check : Circle;
          return (
            <li key={step.id} className="flex items-start gap-2">
              <Icon
                aria-hidden
                className="mt-0.5 h-3.5 w-3.5 shrink-0"
                style={{
                  color: isDone ? "var(--positive-text)" : "var(--text-muted)",
                }}
              />
              <div className="min-w-0">
                <span className="font-semibold">{step.title}</span>
                {!isDone && " (not done)"}
                {step.note && <RecordText text={step.note} size="note" muted />}
                {step.result && <StepResult result={step.result} />}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** What the page of a plan shows if it came back. It is about the plan of its iteration. */
export function FinishedPlan({ iteration }: { readonly iteration: Iteration }) {
  const plan = earlierPlanIn(iteration);
  return (
    <div id="section-plan" className="space-y-3">
      <p className="at-subtle border px-3 py-2 text-xs">
        This plan is over. It stays in{" "}
        <InitiativeLink
          path={planPathOf(iteration)}
          className="font-semibold underline underline-offset-2"
        >
          iteration #{iteration.number}
        </InitiativeLink>
        , and nobody can execute or change it.
      </p>
      {plan && <ArchivedPlan plan={plan} />}
    </div>
  );
}

/** Links to the plans that did something for a page or a chain before it came back. */
export function EarlierPlanLinks({
  earlier,
}: {
  readonly earlier: readonly EarlierWork[];
}) {
  return earlier
    .filter((e) => e.steps.length > 0)
    .map(({ iteration, steps }) => (
      <span key={iteration.id} className="block">
        <InitiativeLink
          path={planPathOf(iteration)}
          className="underline underline-offset-2"
        >
          Plan of iteration #{iteration.number}
        </InitiativeLink>{" "}
        ({doneIn(steps)})
      </span>
    ));
}
