import { type ClientSnapshot, InitiativeLink } from "../../../../../client.ts";
import { type Decision, isOver } from "../../../model/decisions/index.ts";

/** The problems that a decision is about, and whether it ends the work on them. */
export function DecisionProblems({
  decision: { problems = [], noWork, status },
  snapshot,
}: {
  readonly decision: Pick<Decision, "problems" | "noWork" | "status">;
  readonly snapshot: Pick<ClientSnapshot, "pages" | "iterations">;
}) {
  if (problems.length === 0 && !noWork) return null;
  const pages = [
    ...snapshot.pages,
    ...snapshot.iterations.flatMap((it) =>
      Object.values(it.pagesByPhase).flat(),
    ),
  ];
  return (
    <div
      data-atelier-component="decision-problems"
      className="at-text-support mt-2 text-xs"
    >
      {problems.length > 0 && (
        <p>
          About:{" "}
          {problems.map((slug, i) => {
            const page = pages.find((p) => p.slug === slug);
            return (
              <span key={slug}>
                {i > 0 && ", "}
                {page ? (
                  <InitiativeLink
                    path={`/pages/${encodeURIComponent(slug)}`}
                    className="underline"
                  >
                    {page.title}
                  </InitiativeLink>
                ) : (
                  slug
                )}
              </span>
            );
          })}
        </p>
      )}
      {noWork && !isOver({ status }) && (
        <p
          className="mt-1 font-semibold"
          style={
            status === "proposed" ? { color: "var(--warn-text)" } : undefined
          }
        >
          {noWorkText(problems.length, status === "proposed")}
        </p>
      )}
    </div>
  );
}

function noWorkText(count: number, isProposed: boolean): string {
  if (count === 0) {
    return "It says that no work is needed, but not for which problem.";
  }
  const chains =
    count === 1 ? "the chain of this problem" : "the chains of these problems";
  return isProposed
    ? `If you accept this, it ends ${chains}. No work is planned for ${count === 1 ? "it" : "them"} then.`
    : `This ended ${chains} without work.`;
}
