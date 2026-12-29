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

/** Everything that is settled, without the groups of the kept pages, and with the added pages. */
export function suggestIteration(
  candidates: IterationCandidates,
  {
    keep = [],
    add = [],
  }: { readonly keep?: readonly string[]; readonly add?: readonly string[] },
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
  const notAddable = add.find(
    (slug) => !candidates.addablePages.includes(slug),
  );
  if (notAddable !== undefined) {
    throw new Error(
      `"${notAddable}" cannot be added. Either it does not exist, it is settled and goes into the iteration anyway, or something still needs it. ${NOTHING} You can add: ${candidates.addablePages.join(", ") || "none"}.`,
    );
  }
  const kept = groups.filter((g) => !g.pages.some((p) => keep.includes(p)));
  return slugsOf(
    choiceOf(
      candidates,
      new Set(kept.map((g) => g.id)),
      new Set([...singles.filter((slug) => !keep.includes(slug)), ...add]),
    ).pages,
  );
}

/** Checks a choice of pages. A group goes into the iteration as a whole, or not at all. */
export function checkIterationChoice(
  candidates: IterationCandidates,
  slugs: readonly string[],
): IterationChoice {
  const { pages, pageGrouping, addablePages } = candidates;
  if (slugs.length === 0) {
    throw new Error(`Choose at least one page. ${NOTHING}`);
  }
  const all = pageGrouping?.groups ?? [];
  const titleOf = (slug: string) =>
    pages.find((p) => p.slug === slug)?.title ?? slug;
  const wanted = new Set(slugs);
  const archivable = new Set(listArchivableGroups(candidates).map((g) => g.id));
  const open = all.find((g) => wanted.has(g.id) && !archivable.has(g.id));
  if (open) {
    throw new Error(
      `The page "${open.id}" is not settled${open.gap ? ` (${open.gap})` : ""}, so it cannot go into an iteration. ${NOTHING}`,
    );
  }
  const groupIds = new Set(all.map((g) => g.id).filter((id) => wanted.has(id)));
  const alone = new Set([
    ...slugsOf(listArchivableSingles(candidates)),
    ...addablePages,
  ]);
  const singles = new Set<string>();
  for (const slug of slugs) {
    const groups = all.filter((g) => g.pages.includes(slug));
    if (groups.length === 0) {
      if (!alone.has(slug)) {
        throw new Error(
          `The page "${slug}" is not settled, or it does not exist. ${NOTHING}`,
        );
      }
      singles.add(slug);
    } else if (!groups.some((g) => groupIds.has(g.id))) {
      throw new Error(
        `The page "${slug}" belongs to "${titleOf(groups[0]?.id ?? "")}", which is not in your choice. Pages that belong together go into an iteration together. ${NOTHING}`,
      );
    }
  }
  const choice = choiceOf(candidates, groupIds, singles);
  const missing = choice.pages.find((p) => !wanted.has(p.slug));
  if (missing) {
    const group = choice.groups.find((g) => g.pages.includes(missing.slug));
    throw new Error(
      `The page "${missing.slug}" also belongs to "${titleOf(group?.id ?? "")}". Pages that belong together go into an iteration together. ${NOTHING}`,
    );
  }
  return choice;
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
