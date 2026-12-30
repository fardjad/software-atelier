/** What an iteration shows of its chains. It saved them, so later changes do not matter. */
import { type ReactNode, useId } from "react";
import {
  type CollectionRecord,
  type CollectionRecordsMap,
  type Iteration,
  listIterationPages,
} from "../../../../../model/index.ts";
import {
  type ArchivedChain,
  artifactsOf,
} from "../../../model/chains/index.ts";
import type { Decision } from "../../../model/decisions/index.ts";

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

/** What happened to a decision after the iteration was closed. */
function laterOf(
  id: string,
  { decisions = [] }: CollectionRecordsMap,
): string | null {
  const current = decisions.find((r) => r.id === id);
  if (!current) return "deleted since";
  const { status } = current.data as unknown as Decision;
  return status === "replaced" ? "replaced since" : null;
}

function ChainCard({
  chain,
  iteration,
  records,
  onOpenPage,
}: {
  readonly chain: ArchivedChain;
  readonly iteration: Iteration;
  readonly records: CollectionRecordsMap;
  readonly onOpenPage: (slug: string) => void;
}) {
  const pages = listIterationPages(iteration).filter((p) =>
    chain.pages.includes(p.slug),
  );
  const problem = pages.find((p) => p.slug === chain.problem);
  return (
    <li
      className="at-subtle space-y-2 border p-3 text-xs"
      data-atelier-component="iteration-chain"
    >
      <h4 className="font-semibold">{problem?.title ?? chain.problem}</h4>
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

export function IterationChains({
  iteration,
  records,
  onOpenPage,
}: {
  readonly iteration: Iteration;
  readonly records: CollectionRecordsMap;
  readonly onOpenPage: (slug: string) => void;
}) {
  const headingId = useId();
  const { assessment, chains = [] } = artifactsOf(iteration);
  return (
    <>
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
              <ChainCard
                key={chain.problem}
                chain={chain}
                iteration={iteration}
                records={records}
                onOpenPage={onOpenPage}
              />
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
