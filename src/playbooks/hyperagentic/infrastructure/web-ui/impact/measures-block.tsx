/** The measures of an impact page: what they say, and what you can do with them. */
import { useState } from "react";
import {
  type BlockRenderProps,
  mayDo,
  WithAgentChoice,
} from "../../../../../client.ts";
import { isTaskFinal } from "../../../../../model/index.ts";
import { chainsOf } from "../../../model/chains/index.ts";
import {
  hasPrompt,
  MEASURE_ACTION,
  MEASURE_ORIGIN,
  measuredGoal,
  measuresOf,
} from "../../../model/impact/index.ts";
import { runOperation } from "../shared/run-operation.ts";
import { ActionError, useAction } from "../shared/use-action.tsx";
import { useFocusBack } from "../shared/use-focus-back.ts";
import { MeasureCard } from "./measure-card.tsx";
import { MeasureForm } from "./measure-form.tsx";

export function MeasuresBlock({ page, snapshot, onReload }: BlockRenderProps) {
  const [isAdding, setIsAdding] = useState(false);
  const buttonOf = useFocusBack(isAdding ? "add" : null);
  const { busy, error, run } = useAction(onReload);
  const inChains = chainsOf(snapshot).flatMap((c) => c.goals);
  const goals = measuresOf(snapshot.records)
    .filter((m) => m.page === page.slug)
    .map(
      (measure) =>
        inChains.find((g) => g.measure.id === measure.id) ??
        measuredGoal(measure, ""),
    );
  const met = goals.filter((g) => g.state === "met").length;
  const tasks = snapshot.signals
    .flatMap((s) => s.tasks)
    .filter((t) => t.origin?.kind === MEASURE_ORIGIN && !isTaskFinal(t));
  const taskOf = (id: string) => tasks.find((t) => t.origin?.id === id);
  const canUpdate = goals.some(
    ({ measure }) => hasPrompt(measure) && !taskOf(measure.id),
  );

  return (
    <section
      aria-labelledby="measures"
      data-atelier-component="measures"
      className="space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="measures" className="text-[17px] font-bold">
          Measures
          {goals.length > 0 && (
            <span className="at-text-support ml-2 text-xs font-normal">
              {met} of {goals.length} met
            </span>
          )}
        </h2>
        {canUpdate && mayDo("send-work") && (
          <WithAgentChoice
            snapshot={snapshot}
            auto={{ action: MEASURE_ACTION }}
          >
            {({ chosenAgent }) => (
              <button
                type="button"
                disabled={busy}
                title="Agents find a new result for each measure that has a prompt"
                onClick={() =>
                  void run(() =>
                    runOperation("update-impact", {
                      page: page.slug,
                      ...(chosenAgent ? { agent: chosenAgent } : {}),
                    }),
                  )
                }
                className="at-btn-primary px-2.5 py-1 text-xs font-semibold disabled:opacity-40"
              >
                Update all
              </button>
            )}
          </WithAgentChoice>
        )}
      </div>
      <ActionError error={error} />
      {goals.length === 0 && !isAdding && (
        <p className="at-text-muted text-xs">
          No measures yet. A measure says how you see that something got better.
        </p>
      )}
      <ul className="space-y-3">
        {goals.map((goal) => (
          <li key={goal.measure.id}>
            <MeasureCard
              goal={goal}
              task={taskOf(goal.measure.id)}
              snapshot={snapshot}
              onReload={onReload}
            />
          </li>
        ))}
      </ul>
      {mayDo("write") &&
        (isAdding ? (
          <div className="at-surface border p-4">
            <MeasureForm
              page={page.slug}
              snapshot={snapshot}
              onSaved={onReload}
              onClose={() => setIsAdding(false)}
            />
          </div>
        ) : (
          <button
            ref={buttonOf("add")}
            type="button"
            onClick={() => setIsAdding(true)}
            className="at-btn-secondary px-2.5 py-1 text-xs font-semibold"
          >
            Add a measure
          </button>
        ))}
    </section>
  );
}
