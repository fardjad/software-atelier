/** Which pages come back from iterations, from which one each of them, and what stays there. */
import type {
  Iteration,
  IterationPage,
  Page,
  RemovedLinks,
} from "./initiative.ts";
import { listIterationPages } from "./initiative.ts";
import { withoutLinksTo } from "./iteration-choice.ts";

/** Pages of an iteration that only come back together. */
export interface ArchivedGroup {
  /** The slug of the main page. */
  readonly id: string;
  readonly pages: readonly string[];
}

/** A group that comes back, or a page that is in none. */
export interface ReturningGroup extends ArchivedGroup {
  /** The id of the iteration that it was archived in. */
  readonly iteration: string;
}

export interface ReturningPage {
  readonly page: Page;
  /** The id of the iteration that has its newest text. */
  readonly iteration: string;
}

export interface UnarchiveChoice {
  readonly groups: readonly ReturningGroup[];
  readonly pages: readonly ReturningPage[];
  /** The pages that stayed, and that get links back. */
  readonly linked: readonly Page[];
  /** The iterations that change, as they are afterwards. One can have no page left. */
  readonly iterations: readonly Iteration[];
}

export type GroupsOf = (iteration: Iteration) => readonly ArchivedGroup[];

const NOTHING = "Nothing was changed.";

const byTime = (a: Iteration, b: Iteration): number =>
  a.closedAt.localeCompare(b.closedAt) || a.number - b.number;

const pageIn = (iteration: Iteration, slug: string) =>
  listIterationPages(iteration).find((p) => p.slug === slug);

/** Whether the page left its phase with this iteration, and did not stay or come back. */
const hasLeftWith = (iteration: Iteration, slug: string): boolean => {
  const page = pageIn(iteration, slug);
  return page !== undefined && !page.copy;
};

/** The iteration that a page comes back from: the newest one that it left with. */
export const iterationToLeave = (
  slug: string,
  iterations: readonly Iteration[],
): Iteration | undefined =>
  [...iterations].sort(byTime).findLast((it) => hasLeftWith(it, slug));

/** The iteration that a page left with after this one. If there is none, it is still in its phase. */
const leftAfter = (
  slug: string,
  iteration: Iteration,
  sorted: readonly Iteration[],
): Iteration | undefined =>
  sorted
    .slice(sorted.indexOf(iteration) + 1)
    .find((it) => hasLeftWith(it, slug));

/**
 * What the iterations keep of pages that were deleted. The newest copy of such a page is the only
 * one now, so it counts as the page. A new page with the same slug gets none of its links.
 */
export function withoutDeleted(
  iterations: readonly Iteration[],
  slugs: readonly string[],
): readonly Iteration[] {
  const sorted = [...iterations].sort(byTime);
  const isCopyOf = (it: Iteration, slug: string) =>
    pageIn(it, slug)?.copy === true;
  const newest = new Map(
    slugs.flatMap((slug) => {
      const last = sorted.findLast((it) => pageIn(it, slug));
      return last && isCopyOf(last, slug) ? [[slug, last.id] as const] : [];
    }),
  );
  const next = sorted.map((it): Iteration => {
    if (![...newest.values()].includes(it.id)) return it;
    return {
      ...it,
      pagesByPhase: Object.fromEntries(
        Object.entries(it.pagesByPhase).map(([phase, pages]) => [
          phase,
          pages.map((page) => {
            if (newest.get(page.slug) !== it.id) return page;
            const { copy: _, ...own } = page;
            return own;
          }),
        ]),
      ),
    };
  });
  return next.map((it) => {
    const { links = [], ...rest } = it;
    const left = links.filter(
      (l) => !slugs.includes(l.page) || leftAfter(l.page, it, next),
    );
    if (left.length === links.length) return it;
    return { ...rest, ...(left.length > 0 ? { links: left } : {}) };
  });
}

const slugOf = (dependency: string): string => dependency.replace(/^page:/, "");

/** The groups and single pages of an iteration to bring back for these slugs, or all of them. */
function groupsFor(
  iteration: Iteration,
  groupsOf: GroupsOf,
  slugs?: ReadonlySet<string>,
): readonly ReturningGroup[] {
  const pages = listIterationPages(iteration);
  const there = new Set(pages.map((p) => p.slug));
  const groups = groupsOf(iteration)
    .map((g) => ({
      ...{ id: g.id, iteration: iteration.id },
      pages: g.pages.filter((slug) => there.has(slug)),
    }))
    .filter((g) => g.pages.length > 0);
  const singles = pages
    .filter((p) => !p.copy && !groups.some((g) => g.pages.includes(p.slug)))
    .map(({ slug }) => ({ id: slug, pages: [slug], iteration: iteration.id }));
  if (!slugs) return [...groups, ...singles];
  const wanted = new Set(
    [...slugs].flatMap((slug) => {
      const own = [...groups, ...singles].filter((g) => g.pages.includes(slug));
      const named = own.filter((g) => slugs.has(g.id));
      return named.length > 0 ? named : own;
    }),
  );
  return [...wanted];
}

/** The groups that the user means: those of some pages, or a whole iteration. */
function chosenGroups(
  wanted:
    | { readonly pages: readonly string[] }
    | { readonly iteration: string },
  live: ReadonlySet<string>,
  iterations: readonly Iteration[],
  groupsOf: GroupsOf,
): readonly ReturningGroup[] {
  if ("iteration" in wanted) {
    const iteration = iterations.find((it) => it.id === wanted.iteration);
    if (!iteration) {
      throw new Error(
        `There is no iteration "${wanted.iteration}". \`atelier iteration list\` shows their ids. ${NOTHING}`,
      );
    }
    const groups = groupsFor(iteration, groupsOf);
    if (groups.length > 0) return groups;
    throw new Error(
      `Nothing is left in iteration #${iteration.number}. Its pages came back already. ${NOTHING}`,
    );
  }
  if (wanted.pages.length === 0) {
    throw new Error(`Choose at least one page. ${NOTHING}`);
  }
  const slugsOf = new Map<Iteration, Set<string>>();
  for (const slug of wanted.pages) {
    const from = iterationToLeave(slug, iterations);
    if (!from) {
      throw new Error(
        live.has(slug)
          ? `The page "${slug}" is not archived. ${NOTHING}`
          : `No iteration has the page "${slug}". ${NOTHING}`,
      );
    }
    slugsOf.set(from, (slugsOf.get(from) ?? new Set()).add(slug));
  }
  return [...slugsOf].flatMap(([it, slugs]) => groupsFor(it, groupsOf, slugs));
}

/** Older iterations have only the text of a page. */
const toPage = (
  { copy: _copy, ...page }: IterationPage,
  { closedAt }: Iteration,
): Page => ({
  ...{ pageType: "note", order: 100, updatedAt: closedAt },
  ...page,
});

/** Puts links back that the archive took out, in their old order. */
function withLinks<P extends Pick<Page, "dependsOn" | "parentSlug">>(
  page: P,
  links: RemovedLinks,
  back: ReadonlySet<string>,
): P {
  const now = page.dependsOn ?? [];
  const old = links.dependsOn ?? [];
  const dependsOn = [
    ...old.filter((dep) => now.includes(dep) || back.has(slugOf(dep))),
    ...now.filter((dep) => !old.includes(dep)),
  ];
  const { parentSlug } = links;
  const getsParent =
    page.parentSlug === undefined &&
    parentSlug !== undefined &&
    back.has(parentSlug);
  if (!getsParent && dependsOn.length === now.length) return page;
  return {
    ...page,
    ...(dependsOn.length > 0 ? { dependsOn } : {}),
    ...(getsParent ? { parentSlug } : {}),
  };
}

const namesOneOf = (
  { dependsOn = [], parentSlug }: RemovedLinks,
  slugs: ReadonlySet<string>,
): boolean =>
  dependsOn.some((dep) => slugs.has(slugOf(dep))) ||
  (parentSlug !== undefined && slugs.has(parentSlug));

/** Works out what happens if these pages, or everything in an iteration, come back. */
export function checkUnarchiveChoice(
  state: {
    readonly pages: readonly Page[];
    readonly iterations: readonly Iteration[];
  },
  wanted:
    | { readonly pages: readonly string[] }
    | { readonly iteration: string },
  groupsOf: GroupsOf,
): UnarchiveChoice {
  const iterations = [...state.iterations].sort(byTime);
  const live = new Map(state.pages.map((p) => [p.slug, p]));
  const groups = chosenGroups(
    wanted,
    new Set(live.keys()),
    iterations,
    groupsOf,
  );

  const sources = new Map<string, Iteration>();
  for (const { iteration: id, pages } of groups) {
    const from = iterations.findIndex((it) => it.id === id);
    for (const slug of pages) {
      const origin = iterations[from];
      if (!origin) continue;
      const isCopy = !hasLeftWith(origin, slug);
      // A page that stayed here can have left later, with another group. That text is newer.
      const source = isCopy ? leftAfter(slug, origin, iterations) : origin;
      if (live.has(slug)) {
        if (!source) continue;
        throw new Error(
          `The page "${slug}" cannot come back, because another page has the same slug now. Delete or archive that one first. ${NOTHING}`,
        );
      }
      const other = sources.get(slug);
      if (other && source && other !== source) {
        throw new Error(
          `Iterations #${other.number} and #${source.number} both have a page "${slug}", so only one of them can come back. ${NOTHING}`,
        );
      }
      sources.set(slug, source ?? other ?? origin);
    }
  }

  const after = new Map(
    iterations.map((it) => [
      it.id,
      withoutReturned(
        it,
        groups.filter((g) => g.iteration === it.id),
        new Set([...sources].filter(([, s]) => s === it).map(([slug]) => slug)),
        groupsOf,
      ),
    ]),
  );
  return {
    groups,
    ...linkPages(state.pages, sources, after, iterations),
  };
}

/** An iteration without the groups that came back. A page that another group has stays as a copy. */
function withoutReturned(
  iteration: Iteration,
  groups: readonly ArchivedGroup[],
  left: ReadonlySet<string>,
  groupsOf: GroupsOf,
): Iteration {
  if (groups.length === 0 && left.size === 0) return iteration;
  const ids = new Set(groups.map((g) => g.id));
  const needed = new Set(
    groupsOf(iteration)
      .filter((g) => !ids.has(g.id))
      .flatMap((g) => g.pages),
  );
  const touched = new Set([...groups.flatMap((g) => g.pages), ...left]);
  const { reasons = [], builtOn = {}, ...rest } = iteration;
  const keptReasons = reasons.filter((r) => !ids.has(r.page));
  const isLeft = (artifact: string) => left.has(artifact.replace(/^page:/, ""));
  const keptInputs = Object.entries(builtOn)
    .filter(([id]) => !isLeft(id))
    .map(
      ([id, inputs]) =>
        [
          id,
          Object.fromEntries(
            Object.entries(inputs).filter(([upId]) => !isLeft(upId)),
          ),
        ] as const,
    )
    .filter(([, inputs]) => Object.keys(inputs).length > 0);
  return {
    ...rest,
    pagesByPhase: Object.fromEntries(
      Object.entries(iteration.pagesByPhase)
        .map(
          ([phase, pages]) =>
            [
              phase,
              pages.flatMap((page) => {
                if (!touched.has(page.slug)) return [page];
                if (!needed.has(page.slug)) return [];
                return [left.has(page.slug) ? { ...page, copy: true } : page];
              }),
            ] as const,
        )
        .filter(([, pages]) => pages.length > 0),
    ) as Iteration["pagesByPhase"],
    ...(keptReasons.length > 0 ? { reasons: keptReasons } : {}),
    ...(keptInputs.length > 0
      ? { builtOn: Object.fromEntries(keptInputs) }
      : {}),
  };
}

/**
 * Gives every page its links to what came back. A page that stayed gets them now, and one that was
 * archived later gets them in its iteration. Links to what is still archived wait there.
 */
function linkPages(
  stayed: readonly Page[],
  sources: ReadonlyMap<string, Iteration>,
  after: Map<string, Iteration>,
  before: readonly Iteration[],
): Omit<UnarchiveChoice, "groups"> {
  const pages = new Map(stayed.map((p) => [p.slug, p]));
  for (const [slug, source] of sources) {
    const page = pageIn(source, slug);
    if (page) pages.set(slug, toPage(page, source));
  }
  const all = () => before.flatMap((it) => after.get(it.id) ?? []);

  /** Where a page that did not come back is, if a page of this iteration or an earlier one means it. */
  const placeOf = (slug: string, from: Iteration, isWithin: boolean) => {
    const it =
      isWithin && hasLeftWith(from, slug)
        ? from
        : leftAfter(slug, from, before);
    return it && sources.get(slug) !== it ? after.get(it.id) : undefined;
  };
  const anyPlaceOf = (slug: string) =>
    all().findLast((it) => hasLeftWith(it, slug));
  for (const [slug, source] of sources) {
    const page = pages.get(slug);
    if (!page) continue;
    const named = [...(page.dependsOn ?? []).map(slugOf), page.parentSlug];
    const places = new Map<Iteration, Set<string>>();
    for (const name of named) {
      if (!name) continue;
      // Another page can have the slug by now.
      const place =
        placeOf(name, source, true) ??
        (pages.has(name) ? undefined : anyPlaceOf(name));
      if (!place) continue;
      places.set(place, (places.get(place) ?? new Set()).add(name));
    }
    if (places.size === 0) continue;
    const { dependsOn, parentSlug } = page;
    const links: RemovedLinks = {
      page: slug,
      ...(dependsOn ? { dependsOn } : {}),
      ...(parentSlug === undefined ? {} : { parentSlug }),
    };
    for (const place of places.keys()) {
      const others = (place.links ?? []).filter((l) => l.page !== slug);
      after.set(place.id, { ...place, links: [...others, links] });
    }
    const archived = new Set([...places.values()].flatMap((s) => [...s]));
    pages.set(slug, withoutLinksTo(archived, page));
  }

  for (const source of new Set(sources.values())) {
    const back = new Set(
      [...sources].filter(([, s]) => s === source).map(([slug]) => slug),
    );
    const current = after.get(source.id);
    if (!current?.links) continue;
    for (const links of current.links.filter((l) => namesOneOf(l, back))) {
      const place = placeOf(links.page, source, false);
      const page = place ? undefined : pages.get(links.page);
      if (place) after.set(place.id, withLinksIn(place, links, back));
      if (page) pages.set(links.page, withLinks(page, links, back));
    }
    const latest = after.get(source.id) ?? current;
    const waiting = new Set(
      listIterationPages(latest)
        .filter((p) => !p.copy || !pages.has(p.slug))
        .map((p) => p.slug),
    );
    const { links = [], ...rest } = latest;
    const kept = links.filter((l) => namesOneOf(l, waiting));
    after.set(source.id, {
      ...rest,
      ...(kept.length > 0 ? { links: kept } : {}),
    });
  }

  return {
    pages: [...sources].flatMap(([slug, source]) => {
      const page = pages.get(slug);
      return page ? [{ page, iteration: source.id }] : [];
    }),
    linked: stayed.flatMap((old) => {
      const page = pages.get(old.slug);
      return page && page !== old ? [page] : [];
    }),
    iterations: before.flatMap((it) => {
      const next = after.get(it.id);
      return next && next !== it ? [next] : [];
    }),
  };
}

const withLinksIn = (
  iteration: Iteration,
  links: RemovedLinks,
  back: ReadonlySet<string>,
): Iteration => ({
  ...iteration,
  pagesByPhase: Object.fromEntries(
    Object.entries(iteration.pagesByPhase).map(([phase, pages]) => [
      phase,
      pages.map((p) => (p.slug === links.page ? withLinks(p, links, back) : p)),
    ]),
  ),
});
