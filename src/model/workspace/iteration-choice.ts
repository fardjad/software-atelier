/** Which pages go into an iteration. The server, the CLI, and the browser all ask here. */
import type { PageGroup, PageGrouping } from "./alignment.ts";
import type { Page, PageState } from "./initiative.ts";
import { type PageTemplate, staysInPhase } from "./templates.ts";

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

/** A group, or a page that is in none. */
export interface Archivable {
  /** The main page of the group, or the page. */
  readonly page: Page;
  readonly pages: readonly string[];
  readonly isGroup: boolean;
  /** Then it goes, unless somebody wants it to stay. */
  readonly isSettled: boolean;
  /** Only there if it needs a reason. */
  readonly missing?: readonly string[];
}

/** Everything that somebody can archive, also with a reason. Some page types always stay. */
export function listArchivables({
  pages,
  pageStates,
  templates,
  pageGrouping,
  addablePages,
}: IterationCandidates): readonly Archivable[] {
  const groups = pageGrouping?.groups ?? [];
  const grouped = new Set(groups.flatMap((g) => g.pages));
  return pages.flatMap((page): readonly Archivable[] => {
    const { slug } = page;
    const group = groups.find((g) => g.id === slug);
    if (staysInPhase(page, templates) || (!group && grouped.has(slug))) {
      return [];
    }
    const isSettled = (group?.state ?? pageStates[slug]) === "settled";
    const isReady = isSettled || (!group && addablePages.includes(slug));
    return [
      {
        ...{ page, pages: group?.pages ?? [slug] },
        ...{ isGroup: group !== undefined, isSettled },
        ...(isReady
          ? {}
          : {
              missing: group
                ? (group.missing ?? [])
                : ["The work for this page is not done"],
            }),
      },
    ];
  });
}

/** The ids of the groups, and the slugs of the pages that are in none. */
const idsOf = (chosen: readonly Archivable[]) => ({
  groups: new Set(chosen.filter((a) => a.isGroup).map((a) => a.page.slug)),
  singles: new Set(chosen.filter((a) => !a.isGroup).map((a) => a.page.slug)),
});

/** What happens to the pages if somebody archives these. */
export function previewArchive(
  candidates: IterationCandidates,
  chosen: readonly Archivable[],
): IterationChoice {
  const { groups, singles } = idsOf(chosen);
  return choiceOf(candidates, groups, singles);
}

/** What happens to the pages of these groups, and to these pages without a group. */
function choiceOf(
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
  const all = listArchivables(candidates).filter((a) => a.isSettled);
  const { pages, copies } = previewArchive(candidates, all);
  const settled = slugsOf([...pages, ...copies]);
  const unknown = keep.find((slug) => !settled.includes(slug));
  if (unknown !== undefined) {
    throw new Error(
      `"${unknown}" is not one of the settled pages, so it stays anyway or does not exist. ${NOTHING} These are settled: ${settled.join(", ") || "none"}.`,
    );
  }
  const left = all.filter((a) => !a.pages.some((p) => keep.includes(p)));
  return slugsOf(previewArchive(candidates, left).pages);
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
  const { pages, templates } = candidates;
  const pageOf = new Map(pages.map((p) => [p.slug, p]));
  const { groupIds, singles } = groupsNamed(candidates, slugs);
  const main = [...groupIds, ...singles].flatMap((s) => pageOf.get(s) ?? []);
  const living = main.find((page) => staysInPhase(page, templates));
  if (living) {
    throw new Error(
      `The page "${living.slug}" always stays in its phase. ${NOTHING}`,
    );
  }
  const archivables = listArchivables(candidates);
  return {
    ...choiceOf(candidates, groupIds, singles),
    unready: main.flatMap(({ slug, title }) => {
      const missing = archivables.find((a) => a.page.slug === slug)?.missing;
      return missing ? [{ page: slug, title, missing }] : [];
    }),
  };
}

/** The pages that somebody deletes. A page that always stays in its phase only goes if it is named. */
export function checkPagesToDelete(
  candidates: IterationCandidates,
  slugs: readonly string[],
  withGroups: boolean,
): { readonly pages: readonly Page[]; readonly kept: readonly Page[] } {
  const { groupIds, singles } = groupsNamed(candidates, slugs);
  if (!withGroups) {
    return {
      pages: candidates.pages.filter((p) => slugs.includes(p.slug)),
      kept: [],
    };
  }
  const { pages, copies } = choiceOf(candidates, groupIds, singles);
  return { pages, kept: copies };
}

/** The groups of these pages, and the pages that are in none. */
function groupsNamed(
  { pages, pageGrouping }: IterationCandidates,
  slugs: readonly string[],
): { readonly groupIds: Set<string>; readonly singles: Set<string> } {
  if (slugs.length === 0) {
    throw new Error(`Choose at least one page. ${NOTHING}`);
  }
  const unknown = slugs.find((slug) => !pages.some((p) => p.slug === slug));
  if (unknown !== undefined) {
    throw new Error(`The page "${unknown}" does not exist. ${NOTHING}`);
  }
  const all = pageGrouping?.groups ?? [];
  const names = new Set(slugs);
  const groupIds = new Set<string>();
  const singles = new Set<string>();
  for (const slug of slugs) {
    const own = all.filter((g) => g.pages.includes(slug));
    const chosen = own.filter((g) => names.has(g.id));
    for (const { id } of chosen.length > 0 ? chosen : own) groupIds.add(id);
    if (own.length === 0) singles.add(slug);
  }
  return { groupIds, singles };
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
