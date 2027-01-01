import {
  type CollectionRecordsMap,
  type Iteration,
  type Page,
  type PageTemplate,
  parsePlaceholder,
  resolvePageTemplate,
} from "../../../../model/index.ts";
import type { Decision, Question } from "../decisions/index.ts";
import { allOpenQuestions, grillingOf } from "../grilling/index.ts";
import type { IterationArtifacts } from "./chains.ts";

/** Which open questions belong to a page, and which ones it lists. */

export interface QuestionState {
  readonly pages: readonly Page[];
  readonly records: CollectionRecordsMap;
  readonly templates: readonly PageTemplate[];
  readonly iterations: readonly Iteration[];
}

const TREE = "grilling-tree";
const LISTS = ["phase-questions", TREE];

const blocksOf = ({ pageType }: Page, { templates }: QuestionState) =>
  resolvePageTemplate(pageType, templates).blocks;

/** Whether the page lists open questions of its phase that no page shows. */
const listsQuestions = (page: Page, state: QuestionState): boolean =>
  blocksOf(page, state).some((block) => LISTS.includes(block));

/** The ids of the questions that a text shows with a placeholder on a line of its own. */
function shownIn(body: string): readonly string[] {
  let inFence = false;
  return body.split("\n").flatMap((line) => {
    if (/^\s*```/.test(line)) inFence = !inFence;
    const placeholder = inFence ? null : parsePlaceholder(line);
    return placeholder?.playbook === "hyperagentic" &&
      placeholder.kind === "question"
      ? [placeholder.id]
      : [];
  });
}

/** What the page shows itself, and what its grilling asked. */
const placedOn = (
  { slug, body }: Page,
  { records }: Pick<QuestionState, "records">,
): readonly string[] => {
  const grilling = grillingOf(records, slug);
  return [
    ...shownIn(body),
    ...(grilling ? allOpenQuestions(grilling, records) : []),
  ];
};

const openQuestionsIn = ({
  records,
}: Pick<QuestionState, "records">): readonly Question[] =>
  (records.questions ?? [])
    .map((r) => r.data as unknown as Question)
    .filter((q) => q.status === "open");

/** The ids of the open questions that these pages show or that their grillings asked. */
export function openQuestionsPlacedOn(
  pages: readonly Page[],
  state: Pick<QuestionState, "records">,
): readonly string[] {
  const placed = new Set(pages.flatMap((p) => placedOn(p, state)));
  return openQuestionsIn(state)
    .map((q) => q.id)
    .filter((id) => placed.has(id));
}

/**
 * Which open questions and proposed decisions wait for nobody, because they only belong to archived
 * chains. They wait again once a chain comes back.
 */
export function restingIn({
  pages,
  records,
  iterations,
}: Pick<QuestionState, "pages" | "records" | "iterations">): {
  readonly questions: ReadonlySet<string>;
  readonly decisions: ReadonlySet<string>;
} {
  const kept = iterations.map((i) => (i.artifacts ?? {}) as IterationArtifacts);
  const placed = new Set(openQuestionsPlacedOn(pages, { records }));
  const current = new Set(pages.map((p) => p.slug));
  const isArchived = (decision: string, problem: string) =>
    !current.has(problem) ||
    kept.some((a) =>
      a.chains?.some(
        (c) =>
          c.problem === problem && c.decisions.some((d) => d.id === decision),
      ),
    );
  const archived = new Set(
    kept.flatMap(({ chains = [] }) =>
      chains.flatMap((c) => c.decisions.map((d) => d.id)),
    ),
  );
  return {
    questions: new Set(
      kept
        .flatMap((a) => a.openQuestions ?? [])
        .filter((id) => !placed.has(id)),
    ),
    decisions: new Set(
      (records.decisions ?? [])
        .map((r) => r.data as unknown as Decision)
        .filter(
          ({ id, status, problems = [] }) =>
            status === "proposed" &&
            archived.has(id) &&
            problems.every((problem) => isArchived(id, problem)),
        )
        .map((d) => d.id),
    ),
  };
}

/**
 * Returns the open questions that belong to a group of pages. A question that no page shows and
 * no grilling asked belongs to every page that lists it. The grilling of a page that was deleted
 * does not count. A question of an archived page belongs to that page, and to no other one.
 */
export function questionsByPages(
  state: QuestionState,
): (pages: readonly Page[]) => readonly Question[] {
  const open = openQuestionsIn(state);
  const byPage = new Map(
    state.pages.map((p) => [p.slug, new Set(placedOn(p, state))]),
  );
  const archived = state.iterations.flatMap(
    (i) => (i.artifacts as IterationArtifacts | undefined)?.openQuestions ?? [],
  );
  const placed = new Set([
    ...[...byPage.values()].flatMap((ids) => [...ids]),
    ...archived,
  ]);
  return (pages) =>
    open.filter((q) =>
      placed.has(q.id)
        ? pages.some((p) => byPage.get(p.slug)?.has(q.id))
        : pages.some((p) => p.phase === q.phase && listsQuestions(p, state)),
    );
}

/**
 * The open questions that a page lists. A page in a chain lists those of its phase that belong to
 * one of its chains, whose pages are in `chains`.
 */
export function questionsListedOn(
  page: Page,
  chains: readonly (readonly Page[])[],
  state: QuestionState,
): readonly Question[] {
  const belongTo = questionsByPages(state);
  const own = new Set(shownIn(page.body));
  const showsNoPlaceholders = blocksOf(page, state).includes(TREE);
  return belongTo(chains.length > 0 ? chains.flat() : [page]).filter(
    (q) => q.phase === page.phase || (showsNoPlaceholders && own.has(q.id)),
  );
}
