/** Which open questions belong to a page, and which ones it lists. */
import {
  type CollectionRecordsMap,
  type Page,
  type PageTemplate,
  parsePlaceholder,
  resolvePageTemplate,
} from "../../model/index.ts";
import { allOpenQuestions, grillingOf } from "./grilling-state.ts";
import { PLAYBOOK_ID } from "./id.ts";
import type { Question } from "./schemas.ts";

export interface QuestionState {
  readonly pages: readonly Page[];
  readonly records: CollectionRecordsMap;
  readonly templates: readonly PageTemplate[];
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
    return placeholder?.playbook === PLAYBOOK_ID &&
      placeholder.kind === "question"
      ? [placeholder.id]
      : [];
  });
}

/** What the page shows itself, and what its grilling asked. */
const placedOn = (
  { slug, body }: Page,
  { records }: QuestionState,
): readonly string[] => {
  const grilling = grillingOf(records, slug);
  return [
    ...shownIn(body),
    ...(grilling ? allOpenQuestions(grilling, records) : []),
  ];
};

/**
 * Returns the open questions that belong to a group of pages. A question that no page shows and
 * no grilling asked belongs to every page that lists it. The grilling of a page that was deleted
 * does not count.
 */
export function questionsByPages(
  state: QuestionState,
): (pages: readonly Page[]) => readonly Question[] {
  const open = (state.records.questions ?? [])
    .map((r) => r.data as unknown as Question)
    .filter((q) => q.status === "open");
  const byPage = new Map(
    state.pages.map((p) => [p.slug, new Set(placedOn(p, state))]),
  );
  const placed = new Set([...byPage.values()].flatMap((ids) => [...ids]));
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
