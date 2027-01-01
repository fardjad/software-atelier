/** What an iteration shows of its chains. It saved them, so later changes do not matter. */
import { type ReactNode, useId } from "react";
import {
  ArchivedBecause,
  type PlaybookViewsSpec,
} from "../../../../../client.ts";
import {
  type CollectionRecord,
  type CollectionRecordsMap,
  type Iteration,
  listIterationPages,
} from "../../../../../model/index.ts";
import {
  type ArchivedChain,
  archivedGoals,
  artifactsOf,
} from "../../../model/chains/index.ts";
import type { Decision } from "../../../model/decisions/index.ts";
import { isImpactPage, resultText } from "../../../model/impact/index.ts";
import { ArchiveBasis } from "../decisions/decision-approval.tsx";

type IterationProps = Parameters<
  NonNullable<PlaybookViewsSpec["iterationExtras"]>
>[0];

/** The diagrams and questions that the copies of an iteration show. */
export function savedRecordsOf(iteration: Iteration): CollectionRecordsMap {
  const { diagrams = [], questions = [] } = artifactsOf(iteration);
  const recordsOf = (
    collection: string,
    all: readonly Readonly<Record<string, unknown>>[],
  ) =>
    all.map(
      (data): CollectionRecord => ({
        id: String(data.id),
        collection,
        data,
        updatedAt: iteration.closedAt,
      }),
    );
  return {
    diagrams: recordsOf("diagrams", diagrams),
    questions: recordsOf("questions", questions),
  };
}

function Part({
  label,
  children,
}: {
  readonly label: string;
  readonly children: ReactNode;
}) {
  return (
    <div>
      <dt className="at-text-muted font-semibold">{label}</dt>
      <dd>
        <ul className="mt-0.5 space-y-0.5">{children}</ul>
      </dd>
    </div>
  );
}

/** What happened to a decision since its iteration. */
function laterOf(
  id: string,
  { decisions = [] }: CollectionRecordsMap,
): string | null {
  const current = decisions.find((r) => r.id === id);
  if (!current) return "deleted since";
  const { status } = current.data as unknown as Decision;
  return status === "replaced" || status === "removed"
    ? `${status} since`
    : null;
}

function ChainCard({
  chain,
  iteration,
  records,
  onOpenPage,
  unarchive,
}: IterationProps & { readonly chain: ArchivedChain }) {
  const pages = listIterationPages(iteration).filter((p) =>
    chain.pages.includes(p.slug),
  );
  const problem = pages.find((p) => p.slug === chain.problem);
  const title = problem?.title ?? chain.problem;
  const onUnarchive = unarchive(chain.problem);
  const reason = iteration.reasons?.find((r) => r.page === chain.problem);
  const goals = archivedGoals(iteration).filter((g) =>
    chain.pages.includes(g.measure.page),
  );
  return (
    <li
      className="at-subtle space-y-2 border p-3 text-xs"
      data-atelier-component="iteration-chain"
    >
      <div className="flex items-start justify-between gap-2">
        <h4 className="font-semibold">{title}</h4>
        {onUnarchive && (
          <button
            type="button"
            aria-label={`Unarchive ${title}`}
            onClick={onUnarchive}
            className="at-btn-secondary shrink-0 px-2 py-0.5 font-semibold"
          >
            Unarchive
          </button>
        )}
      </div>
      {reason && (
        <div style={{ color: "var(--warn-text)" }}>
          <ArchivedBecause reason={reason} />
          <ArchiveBasis basis={reason.basis} />
        </div>
      )}
      <dl className="space-y-2">
        <Part label="Pages">
          {pages.map((page) => (
            <li key={page.slug}>
              <button
                type="button"
                onClick={() => onOpenPage(page.slug)}
                className="text-left underline underline-offset-2"
              >
                {page.title}
              </button>
              {page.copy && " (copy, the page stayed in its phase)"}
            </li>
          ))}
        </Part>
        {chain.decisions.length > 0 && (
          <Part label="Decisions">
            {chain.decisions.map(({ id, title, verdict, noWork }) => {
              const later = laterOf(id, records);
              return (
                <li key={id}>
                  <span className="font-semibold">{title}</span>
                  {later && ` (${later})`}
                  {verdict && (
                    <span className="at-text-support block">{verdict}</span>
                  )}
                  {noWork && (
                    <span className="at-text-muted block">
                      No work was needed.
                    </span>
                  )}
                </li>
              );
            })}
          </Part>
        )}
        {goals.length > 0 && (
          <Part label="Measures">
            {goals.map(({ measure, state, result }) => (
              <li key={measure.id}>
                {measure.name}:{" "}
                {result
                  ? `${resultText(result)} (${state === "met" ? "met" : "not met"})`
                  : "not measured"}
              </li>
            ))}
          </Part>
        )}
        {chain.steps.length > 0 && (
          <Part label="Finished steps">
            {chain.steps.map(({ id, title }) => (
              <li key={id}>{title}</li>
            ))}
          </Part>
        )}
      </dl>
    </li>
  );
}

export function IterationChains(props: IterationProps) {
  const { iteration } = props;
  const headingId = useId();
  const { assessment, chains = [] } = artifactsOf(iteration);
  const hasImpact =
    Boolean(assessment?.summary) ||
    listIterationPages(iteration).some(isImpactPage);
  return (
    <>
      {!hasImpact && (
        <p className="at-text-muted text-xs">No impact is defined.</p>
      )}
      {assessment?.summary && (
        <div className="at-subtle border p-3 text-xs">
          <span className="at-text-muted font-mono text-[10px] font-semibold uppercase">
            Impact:{" "}
          </span>
          <span className="at-text-support">{assessment.summary}</span>
        </div>
      )}
      {chains.length > 0 && (
        <section aria-labelledby={headingId} className="space-y-2">
          <h3
            id={headingId}
            className="font-mono text-[11px] font-bold uppercase tracking-wider"
          >
            Chains ({chains.length})
          </h3>
          <ul className="grid gap-2 sm:grid-cols-2">
            {chains.map((chain) => (
              <ChainCard key={chain.problem} chain={chain} {...props} />
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
