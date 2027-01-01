import type { Decision } from "./schemas.ts";

/** What happens to decisions and questions when pages are deleted. */

/** Whether a decision no longer applies. */
export const isOver = ({ status }: Pick<Decision, "status">): boolean =>
  status === "replaced" || status === "removed";

export const isRemoved = (data: { readonly status?: unknown } | undefined) =>
  data?.status === "removed";

/**
 * A decision without the ones that had replaced it and that are gone. What replaced those replaces
 * it now. If nothing says any more why it no longer applies, it applies again.
 */
export function withoutReplacements(
  decision: Decision,
  gone: ReadonlyMap<string, Decision>,
): Decision {
  const { replacement, ...rest } = decision;
  if (!replacement?.by?.some((id) => gone.has(id))) return decision;
  const { by, reason, ...why } = replacement;
  const reasons = new Set(reason ? [reason] : []);
  const left = new Set<string>();
  const seen = new Set<string>();
  const follow = (ids: readonly string[]) => {
    for (const id of ids.filter((id) => !seen.has(id))) {
      seen.add(id);
      const next = gone.get(id);
      if (!next) left.add(id);
      else if (next.status === "replaced") {
        if (next.replacement?.reason) reasons.add(next.replacement.reason);
        follow(next.replacement?.by ?? []);
      }
    }
  };
  follow(by);
  if (left.size + reasons.size === 0 && decision.status === "replaced") {
    return { ...rest, status: "accepted" };
  }
  return {
    ...decision,
    replacement: {
      ...why,
      ...(reasons.size > 0 ? { reason: [...reasons].join("\n\n") } : {}),
      ...(left.size > 0 ? { by: [...left] } : {}),
    },
  };
}

/** A decision that is not about these problems any more, because another page can get their slugs. */
export function withoutProblems(
  decision: Decision,
  isGone: (problem: string) => boolean,
): Decision {
  if (!decision.problems?.some(isGone)) return decision;
  const problems = decision.problems.filter((slug) => !isGone(slug));
  if (problems.length > 0) return { ...decision, problems };
  const { noWork: _, noWorkApproval: _said, ...rest } = decision;
  return { ...rest, problems };
}
