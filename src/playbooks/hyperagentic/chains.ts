/** What belongs to the chain of a problem: its discussions, its models, and the steps of the plan. */
import type { Page } from "../../model/index.ts";

type LinkedPage = Pick<Page, "slug" | "phase" | "pageType" | "dependsOn">;

const isProblem = (page: LinkedPage): boolean =>
  page.pageType === "problem-brief";

/** Whether a page names another one as something that it builds on. */
const names = (page: LinkedPage, slug: string): boolean =>
  (page.dependsOn ?? []).some((dep) => dep === slug || dep === `page:${slug}`);

/** The pages in Discuss that name the problem. The decision log is about all problems. */
export const discussionsOf = <P extends LinkedPage>(
  problem: string,
  pages: readonly P[],
): readonly P[] =>
  pages.filter(
    (p) =>
      p.phase === "discuss" &&
      p.pageType !== "decision-log" &&
      names(p, problem),
  );

/**
 * The pages in Model that name a discussion of the problem. If such a page names problems itself,
 * it is only about those, because several problems can share a discussion.
 */
export function modelsOf<P extends LinkedPage>(
  problem: string,
  pages: readonly P[],
): readonly P[] {
  const discussions = discussionsOf(problem, pages);
  const problems = pages.filter(isProblem);
  return pages.filter((p) => {
    if (p.phase !== "model") return false;
    if (!discussions.some((d) => names(p, d.slug))) return false;
    const about = problems.filter((other) => names(p, other.slug));
    return about.length === 0 || about.some((other) => other.slug === problem);
  });
}

/** The ids of the sources that at least one page names in `dependsOn`. */
export const namedSourcesOf = (
  pages: readonly LinkedPage[],
): ReadonlySet<string> =>
  new Set(
    pages.flatMap((p) =>
      (p.dependsOn ?? []).map((dep) =>
        dep.replace(/^(record:sources|sources?):/, ""),
      ),
    ),
  );
