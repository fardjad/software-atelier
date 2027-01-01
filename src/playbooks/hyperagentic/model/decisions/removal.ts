import type { Decision } from "./schemas.ts";

/** What happens to decisions and questions when pages are deleted. */

/** Whether a decision no longer applies. */
export const isOver = ({ status }: Pick<Decision, "status">): boolean =>
  status === "replaced" || status === "removed";

export const isRemoved = (data: { readonly status?: unknown } | undefined) =>
  data?.status === "removed";

/**
 * A decision without the ones that had replaced it and that are gone. If nothing else says why it
 * no longer applies, it applies again.
 */
export function withoutReplacements(
  decision: Decision,
  gone: ReadonlySet<string>,
): Decision {
  const { replacement, ...rest } = decision;
  if (!replacement?.by?.some((id) => gone.has(id))) return decision;
  const { by, ...why } = replacement;
  const left = by.filter((id) => !gone.has(id));
  if (left.length === 0 && !why.reason && decision.status === "replaced") {
    return { ...rest, status: "accepted" };
  }
  return {
    ...decision,
    replacement: { ...why, ...(left.length > 0 ? { by: left } : {}) },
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
