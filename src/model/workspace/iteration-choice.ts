/** Which pages go into an iteration. The server, the CLI, and the browser all ask here. */
import type { PageGroup, PageGrouping } from "./alignment.ts";
import type { Page, PageState } from "./initiative.ts";
import {
  listArchivablePages,
  type PageTemplate,
  staysInPhase,
} from "./templates.ts";

export interface IterationCandidates {
  readonly pages: readonly Page[];
  readonly pageStates: Readonly<Record<string, PageState>>;
  readonly templates: readonly PageTemplate[];
  readonly pageGrouping: PageGrouping | null;
  readonly addablePages: readonly string[];
}

/** Something that can only be archived with a reason. */
export interface Unready {
  /** The slug of the page, or of the main page of its group. */
  readonly page: string;
  readonly title: string;
  readonly missing: readonly string[];
}

export interface IterationChoice {
  /** They leave their phases. */
  readonly pages: readonly Page[];
  /** They stay, for example because another group needs them. The iteration gets a copy. */
  readonly copies: readonly Page[];
  readonly groups: readonly PageGroup[];
}

/** The groups that can be archived as a whole. */
export function listArchivableGroups({
  pages,
  templates,
  pageGrouping,
}: Pick<
  IterationCandidates,
  "pages" | "templates" | "pageGrouping"
>): readonly PageGroup[] {
  const main = new Map(pages.map((p) => [p.slug, p]));
  return (pageGrouping?.groups ?? []).filter(({ id, state }) => {
    const page = main.get(id);
    return page && state === "settled" && !staysInPhase(page, templates);
  });
}

/** The settled pages that are in no group. */
export function listArchivableSingles(
  candidates: IterationCandidates,
): readonly Page[] {
  const grouped = new Set(
    candidates.pageGrouping?.groups.flatMap((g) => g.pages),
  );
  return listArchivablePages(candidates).filter((p) => !grouped.has(p.slug));
}

/** What happens to the pages of these groups, and to these pages without a group. */
export function choiceOf(
  { pages, templates, pageGrouping }: IterationCandidates,
  groupIds: ReadonlySet<string>,
  singles: ReadonlySet<string>,
): IterationChoice {
  const all = pageGrouping?.groups ?? [];
  const groups = all.filter((g) => groupIds.has(g.id));
  const chosen = new Set(groups.flatMap((g) => g.pages));
  const needed = new Set(
    all.filter((g) => !groupIds.has(g.id)).flatMap((g) => g.pages),
  );
  const leaves = (page: Page) =>
    singles.has(page.slug) ||
    (chosen.has(page.slug) &&
      !needed.has(page.slug) &&
      !staysInPhase(page, templates));
  return {
    pages: pages.filter(leaves),
    copies: pages.filter((p) => chosen.has(p.slug) && !leaves(p)),
    groups,
  };
}

const slugsOf = (pages: readonly Page[]) => pages.map((p) => p.slug);

const NOTHING = "Nothing was changed.";

/** Everything that is settled, without the groups of the kept pages. */
export function suggestIteration(
  candidates: IterationCandidates,
  keep: readonly string[] = [],
): readonly string[] {
  const groups = listArchivableGroups(candidates);
  const singles = slugsOf(listArchivableSingles(candidates));
  const all = choiceOf(
    candidates,
    new Set(groups.map((g) => g.id)),
    new Set(singles),
  );
  const settled = slugsOf([...all.pages, ...all.copies]);
  const unknown = keep.find((slug) => !settled.includes(slug));
  if (unknown !== undefined) {
    throw new Error(
      `"${unknown}" is not one of the settled pages, so it stays anyway or does not exist. ${NOTHING} These are settled: ${settled.join(", ") || "none"}.`,
    );
  }
  const kept = groups.filter((g) => !g.pages.some((p) => keep.includes(p)));
  return slugsOf(
    choiceOf(
      candidates,
      new Set(kept.map((g) => g.id)),
      new Set(singles.filter((slug) => !keep.includes(slug))),
    ).pages,
  );
}

/**
 * What goes into an iteration with these pages, and what of it needs a reason. Pages that belong
 * together go together. A page of several groups brings all of them along, unless one of their main
 * pages is named too.
 */
export function checkIterationChoice(
  candidates: IterationCandidates,
  slugs: readonly string[],
): IterationChoice & { readonly unready: readonly Unready[] } {
  const { pages, pageStates, templates, pageGrouping, addablePages } =
    candidates;
  if (slugs.length === 0) {
    throw new Error(`Choose at least one page. ${NOTHING}`);
  }
  const pageOf = new Map(pages.map((p) => [p.slug, p]));
  const unknown = slugs.find((slug) => !pageOf.has(slug));
  if (unknown !== undefined) {
    throw new Error(`The page "${unknown}" does not exist. ${NOTHING}`);
  }
  const all = pageGrouping?.groups ?? [];
  const named = new Set(slugs);
  const groupIds = new Set<string>();
  const singles = new Set<string>();
  for (const slug of slugs) {
    const own = all.filter((g) => g.pages.includes(slug));
    const chosen = own.filter((g) => named.has(g.id));
    for (const { id } of chosen.length > 0 ? chosen : own) groupIds.add(id);
    if (own.length === 0) singles.add(slug);
  }
  const main = [...groupIds, ...singles].flatMap((s) => pageOf.get(s) ?? []);
  const living = main.find((page) => staysInPhase(page, templates));
  if (living) {
    throw new Error(
      `The page "${living.slug}" always stays in its phase. ${NOTHING}`,
    );
  }
  const missingIn = ({ slug }: Page): readonly string[] | null => {
    const group = all.find((g) => g.id === slug);
    if (group) {
      return group.state === "settled" ? null : (group.missing ?? []);
    }
    const isReady =
      pageStates[slug] === "settled" || addablePages.includes(slug);
    return isReady ? null : ["The work for this page is not done"];
  };
  return {
    ...choiceOf(candidates, groupIds, singles),
    unready: main.flatMap((page) => {
      const missing = missingIn(page);
      return missing ? [{ page: page.slug, title: page.title, missing }] : [];
    }),
  };
}

/** A page that stays, without its links to the pages that leave. */
export function withoutLinksTo(gone: ReadonlySet<string>, page: Page): Page {
  const { parentSlug, dependsOn, ...rest } = page;
  const left = dependsOn?.filter((dep) => !gone.has(dep.replace(/^page:/, "")));
  const losesParent = parentSlug !== undefined && gone.has(parentSlug);
  if (!losesParent && left?.length === dependsOn?.length) return page;
  return {
    ...rest,
    ...(parentSlug === undefined || losesParent ? {} : { parentSlug }),
    ...(left ? { dependsOn: left } : {}),
  };
}
