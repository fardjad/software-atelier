import { ArrowRight, BarChart3, FileText, Folder } from "lucide-react";
import {
  InitiativeLink,
  type PlaybookViewsSpec,
} from "../../../../../client.ts";
import {
  driftToReconcile,
  evaluatePhaseCompletion,
} from "../../../../../model/index.ts";
import {
  lastIteration,
  pagesByPhase,
  planInProgress,
  whatWaits,
} from "../../../application/chains/index.ts";
import { chainsOf } from "../../../model/chains/index.ts";
import {
  measuresOf,
  scoreOf,
  workMeasures,
} from "../../../model/plans/index.ts";

const HEADING =
  "at-text-muted mb-2.5 font-mono text-[10px] font-bold tracking-wider uppercase";
const EMPTY = "at-subtle at-text-muted border border-dashed px-4 py-3 text-xs";

/** Says where the work is: what waits for the user, the current pages, and what was done last. */
export const StartPage: PlaybookViewsSpec["initiativeHome"] = ({
  snapshot,
  onOpenPhase,
  onOpenPage,
  onOpenImpact,
}) => {
  const impact = scoreOf([
    ...measuresOf(snapshot.records),
    ...workMeasures(snapshot.impact.numbers),
  ]);
  const waiting = whatWaits(snapshot);
  const toReconcile = driftToReconcile(snapshot.drift).length;
  const plan = planInProgress(snapshot);
  const phases = pagesByPhase(snapshot);
  const chains = chainsOf(snapshot);
  const withGap = chains.filter((c) => c.gap).length;
  const iteration = lastIteration(snapshot);
  const iterationPages = iteration
    ? Object.values(iteration.pagesByPhase).flat().length
    : 0;
  const completions = phases.map(({ phase }) =>
    evaluatePhaseCompletion(phase, {
      phase: phase.id,
      pages: snapshot.pages,
      records: snapshot.records,
    }),
  );
  const met = completions.reduce((sum, c) => sum + c.metCount, 0);
  const criteria = completions.reduce((sum, c) => sum + c.totalCount, 0);

  return (
    <div className="mx-auto max-w-4xl space-y-5 pb-8">
      <div className="at-surface border p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="at-text-muted font-mono text-[10px] tracking-wider uppercase">
              Initiative · {snapshot.playbook.name}
            </div>
            <h1 className="mt-1 text-xl font-bold tracking-tight">
              {snapshot.initiative.title}
            </h1>
            {snapshot.initiative.goal && (
              <p className="at-text-support mt-2 text-sm leading-relaxed">
                {snapshot.initiative.goal}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onOpenImpact}
            className="at-btn-secondary inline-flex shrink-0 items-center gap-1.5 px-3 py-1.5 text-xs font-semibold"
          >
            <BarChart3 className="h-3.5 w-3.5" />
            Atelier Impact ({impact.met}/{impact.evaluated})
          </button>
        </div>
        <p
          data-atelier-component="start-plan"
          className="at-border-subtle mt-4 border-t pt-3 text-xs"
        >
          {plan ? (
            <>
              <span className="font-semibold">Plan in progress:</span>{" "}
              {plan.title}, {plan.done} of {plan.total} steps done.{" "}
              <span className="at-text-muted">
                {met} of {criteria} completion criteria are met.
              </span>
            </>
          ) : (
            <span className="at-text-muted">No plan is in progress.</span>
          )}
        </p>
      </div>

      {toReconcile > 0 && (
        <p
          data-atelier-component="initiative-drift-panel"
          className="border p-4 text-xs font-semibold"
          style={{
            backgroundColor: "var(--warn-subtle)",
            borderColor: "var(--warn-border)",
            color: "var(--warn-text)",
          }}
        >
          {toReconcile} of {snapshot.drift.totalCount} pages and records are
          drifted. Choose Reconcile at the top to see them.
        </p>
      )}

      <section data-atelier-component="start-waiting">
        <h2 className={HEADING}>Waits for you ({waiting.length})</h2>
        {waiting.length === 0 ? (
          <p className={EMPTY}>Nothing waits for you.</p>
        ) : (
          <ul className="at-surface border">
            {waiting.map((item) => (
              <li
                key={item.id}
                className="at-border-subtle border-b last:border-b-0"
              >
                <InitiativeLink
                  path={item.path}
                  className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm hover:opacity-80"
                >
                  <span className="min-w-0">
                    <span className="at-text-muted mr-2 text-xs">
                      {item.kind}
                    </span>
                    <span className="font-semibold">{item.title}</span>
                  </span>
                  <ArrowRight className="at-text-muted h-3.5 w-3.5 shrink-0" />
                </InitiativeLink>
              </li>
            ))}
          </ul>
        )}
      </section>

      {chains.length > 0 && (
        <section data-atelier-component="start-chains">
          <h2 className={HEADING}>Chains ({chains.length})</h2>
          <InitiativeLink
            path="/views/chains"
            className="at-surface flex items-center justify-between gap-3 border px-4 py-3 text-sm hover:opacity-80"
          >
            <span>
              {withGap === 0
                ? "All chains are finished."
                : `${withGap} of ${chains.length} ${chains.length === 1 ? "has" : "have"} a gap.`}
            </span>
            <ArrowRight className="at-text-muted h-3.5 w-3.5 shrink-0" />
          </InitiativeLink>
        </section>
      )}

      <section data-atelier-component="start-pages">
        <h2 className={HEADING}>Current pages ({snapshot.pages.length})</h2>
        {snapshot.pages.length === 0 ? (
          <p className={EMPTY}>
            No pages yet. Open a phase below to add the first one.
          </p>
        ) : (
          <ul className="at-surface border">
            {phases.flatMap(({ phase, pages }) =>
              pages.map((page) => (
                <li
                  key={page.slug}
                  className="at-border-subtle border-b last:border-b-0"
                >
                  <button
                    type="button"
                    onClick={() => onOpenPage(page.slug)}
                    className="flex w-full cursor-pointer items-start gap-3 px-4 py-2.5 text-left hover:opacity-80"
                  >
                    <FileText className="at-text-muted mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span className="min-w-0 flex-1">
                      <span className="text-sm font-semibold">
                        {page.title}
                      </span>
                      {page.summary && (
                        <span className="at-text-support block text-xs">
                          {page.summary}
                        </span>
                      )}
                    </span>
                    <span className="at-text-muted shrink-0 text-xs">
                      {phase.label}
                    </span>
                  </button>
                </li>
              )),
            )}
          </ul>
        )}
      </section>

      {iteration && (
        <section data-atelier-component="start-iteration">
          <h2 className={HEADING}>Last iteration</h2>
          <InitiativeLink
            path={`/iterations/${iteration.id}`}
            className="at-surface flex items-center justify-between gap-3 border px-4 py-3 hover:opacity-80"
          >
            <span className="min-w-0">
              <span className="block text-sm font-semibold">
                {iteration.summary || `Iteration ${iteration.number}`}
              </span>
              <span className="at-text-muted text-xs">
                Iteration {iteration.number}, closed on{" "}
                {iteration.closedAt.slice(0, 10)}, {iterationPages}{" "}
                {iterationPages === 1 ? "page" : "pages"}
              </span>
            </span>
            <ArrowRight className="at-text-muted h-3.5 w-3.5 shrink-0" />
          </InitiativeLink>
        </section>
      )}

      <section>
        <h2 className={HEADING}>Phases ({phases.length})</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          {phases.map(({ phase, pages }) => (
            <button
              key={phase.id}
              type="button"
              onClick={() => onOpenPhase(phase.id)}
              className="at-surface flex cursor-pointer flex-col border p-4 text-left transition hover:opacity-90"
            >
              <span className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-2 text-sm font-bold">
                  <Folder
                    className="h-4 w-4"
                    style={{ color: "var(--accent-text)" }}
                  />
                  {phase.label}
                </span>
                <span className="at-text-muted font-mono text-xs">
                  {pages.length} {pages.length === 1 ? "page" : "pages"}
                </span>
              </span>
              <span className="at-text-support mt-2 block text-xs leading-relaxed">
                {phase.cover.goal}
              </span>
            </button>
          ))}
        </div>
      </section>

      <details className="at-surface border px-5 py-3.5 text-xs">
        <summary className="cursor-pointer font-semibold select-none">
          How the Playbook {snapshot.playbook.name} works
        </summary>
        <p className="at-text-support mt-2 leading-relaxed">
          The plan is small and only has work that is not done yet. It says what
          you want to achieve, what must always be true, how to check the work,
          and how to measure whether it helped. After the work, a build report
          says what came of it.
        </p>
        <ul className="at-text-muted mt-2 list-disc space-y-1 pl-4">
          <li>
            Each solution and decision belongs to a problem from Discover.
          </li>
          <li>
            One-way doors, which are decisions that are hard to reverse, are
            made before the plan.
          </li>
          <li>Each invariant has a check that fails if somebody breaks it.</li>
          <li>
            When chains are finished, close the iteration. It archives them, so
            that the phases only show open work.
          </li>
        </ul>
      </details>
    </div>
  );
};
