import {
  type CollectionRecord,
  type DeletePagesContext,
  listIterationPages,
  type Page,
  placeholdersIn,
  selectRelevantCollectionRecords,
} from "../../../../../model/index.ts";
import { artifactsOf, chainsWithPage } from "../../../model/chains/index.ts";
import type { Decision } from "../../../model/decisions/index.ts";
import { askedIn, grillingOf } from "../../../model/grilling/index.ts";

/** Which decisions and questions belong to deleted pages, and what else still uses them. */

/** A record that belongs to a deleted page. */
export interface Belonging {
  readonly record: CollectionRecord;
  /** The title of the page. */
  readonly page: string;
  /** What keeps it as it is. Missing if it only belongs to deleted pages. */
  readonly keptBy?: string;
}

type State = Pick<
  DeletePagesContext,
  "pages" | "remainingPages" | "iterations" | "records"
>;

const names = (page: Pick<Page, "dependsOn">, record: CollectionRecord) =>
  (page.dependsOn ?? []).some((dep) =>
    [
      record.id,
      `${record.collection}:${record.id}`,
      `record:${record.collection}:${record.id}`,
    ].includes(dep),
  );

const linksTo = (
  page: Parameters<typeof selectRelevantCollectionRecords>[1][number],
  record: CollectionRecord,
): boolean => selectRelevantCollectionRecords([record], [page]).length > 0;

const kept = (page: Pick<Page, "title">) => `The page "${page.title}" uses it`;

const inIteration = (number: number) => `Iteration #${number} has it`;

export function decisionsOf(state: State): readonly Belonging[] {
  const { pages, remainingPages, iterations } = state;
  const all = [...pages, ...remainingPages];
  return (state.records.decisions ?? []).flatMap((record) => {
    const { problems = [] } = record.data as Partial<Decision>;
    /** The problems of the deleted pages that link to it. */
    const linkedFor = new Set<string>();
    const owners = pages.filter((page) => {
      const own = chainsWithPage(page.slug, all).filter((problem) =>
        problems.includes(problem),
      );
      const isLinked = linksTo(page, record);
      if (isLinked) for (const problem of own) linkedFor.add(problem);
      return (
        names(page, record) ||
        (isLinked && own.length > 0) ||
        (page.pageType === "problem-brief" && problems.includes(page.slug))
      );
    });
    const [owner] = owners;
    if (!owner) return [];
    const iteration = iterations.find(
      (it) =>
        it.collections?.decisions?.includes(record.id) ||
        artifactsOf(it).chains?.some((c) =>
          c.decisions.some((d) => d.id === record.id),
        ) ||
        listIterationPages(it).some((p) => linksTo(p, record)),
    );
    const user =
      remainingPages.find((p) => linksTo(p, record)) ??
      remainingPages.find(
        (p) =>
          p.pageType === "problem-brief" &&
          problems.includes(p.slug) &&
          !linkedFor.has(p.slug),
      );
    const keptBy =
      (user && kept(user)) ?? (iteration && inIteration(iteration.number));
    return [{ record, page: owner.title, ...(keptBy ? { keptBy } : {}) }];
  });
}

export function questionsOf(state: State): readonly Belonging[] {
  const { pages, remainingPages, iterations, records } = state;
  const asks = (page: Pick<Page, "slug">, id: string) => {
    const grilling = grillingOf(records, page.slug);
    return grilling !== undefined && askedIn(grilling).includes(id);
  };
  return (records.questions ?? []).flatMap((record) => {
    const { id } = record;
    const owner = pages.find(
      (page) =>
        names(page, record) ||
        asks(page, id) ||
        placeholdersIn(page.body).some(
          (p) => p.kind === "question" && p.id === id,
        ),
    );
    if (!owner) return [];
    const user = remainingPages.find((p) => asks(p, id) || linksTo(p, record));
    const iteration = iterations.find((it) => {
      const { openQuestions, questions, grillings } = artifactsOf(it);
      return (
        openQuestions?.includes(id) ||
        questions?.some((q) => q.id === id) ||
        grillings?.some((g) => askedIn(g).includes(id)) ||
        listIterationPages(it).some((p) => linksTo(p, record))
      );
    });
    const keptBy =
      (user && kept(user)) ?? (iteration && inIteration(iteration.number));
    return [{ record, page: owner.title, ...(keptBy ? { keptBy } : {}) }];
  });
}
