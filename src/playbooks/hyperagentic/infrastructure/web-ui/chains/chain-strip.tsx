/** The line at the top of a page that shows its chain, and the pages of a plan step. */
import { ChevronRight } from "lucide-react";
import { type ClientSnapshot, InitiativeLink } from "../../../../../client.ts";
import { listIterationPages, type Page } from "../../../../../model/index.ts";
import {
  CHAIN_PARTS,
  type ChainPart,
  chainPages,
  chainsOf,
  earlierWorkOf,
  gapText,
  PART_LABELS,
  type ProblemChain,
  partText,
  planPageIn,
  stepAnchor,
} from "../../../model/chains/index.ts";
import type { PlanStep } from "../../../model/plans/index.ts";
import { EarlierPlanLinks } from "../plans/archived-plan.tsx";
import { gapPath, PartIcon } from "./chain-list.tsx";

const LIST_PATH = "/views/chains";
const LINK = "underline-offset-2 hover:underline";

interface PartLink {
  readonly path: string;
  readonly title: string;
  readonly isCurrent: boolean;
}

/** Where a part leads: to its pages, to its next step, or to the list if it has neither. */
function linksOf(
  chain: ProblemChain,
  part: ChainPart,
  current: Page,
  state: Pick<ClientSnapshot, "pages" | "iterations">,
): readonly PartLink[] {
  const inList = { path: LIST_PATH, title: "All chains", isCurrent: false };
  if (part === "plan") {
    const planPage = planPageIn(state);
    const step =
      chain.steps.find((s) => s.status !== "done") ?? chain.steps.at(-1);
    if (!planPage || !step) return [inList];
    // Finished steps can be in the list of archived ones, which is closed at first.
    const anchor = step.status === "done" ? "" : `#${stepAnchor(step.id)}`;
    return [
      {
        path: `/pages/${planPage.slug}${anchor}`,
        title: step.title,
        isCurrent: false,
      },
    ];
  }
  const own = {
    problem: [chain.problem],
    discuss: chain.discussions,
    model: chain.models,
    impact: chain.impacts,
  }[part];
  if (own.length === 0) return [inList];
  return own.map(({ slug, title }) => ({
    path: `/pages/${slug}`,
    title,
    isCurrent: slug === current.slug,
  }));
}

function ChainLine({
  chain,
  page,
  snapshot,
}: {
  readonly chain: ProblemChain;
  readonly page: Page;
  readonly snapshot: ClientSnapshot;
}) {
  const next = gapText(chain);
  return (
    <nav
      aria-label={`Chain of ${chain.problem.title}`}
      data-atelier-component="chain-strip"
      className="at-subtle flex flex-wrap items-center gap-x-3 gap-y-1.5 border px-3 py-2 text-xs"
    >
      <ol className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1.5">
        {CHAIN_PARTS.map((part, i) => {
          const links = linksOf(chain, part, page, snapshot);
          const isCurrent = links.some((l) => l.isCurrent);
          return (
            <li key={part} className="flex min-w-0 items-center gap-1.5">
              {i > 0 && (
                <ChevronRight
                  aria-hidden
                  className="at-text-muted h-3 w-3 shrink-0"
                />
              )}
              <span
                className="flex min-w-0 items-center gap-1.5 border px-1.5 py-0.5"
                style={{
                  borderColor: isCurrent
                    ? "var(--accent-text)"
                    : "var(--border-subtle)",
                  ...(isCurrent
                    ? { backgroundColor: "var(--accent-subtle)" }
                    : {}),
                }}
              >
                <PartIcon state={chain.parts[part]} />
                {links.map((link, n) => {
                  const label = n === 0 ? PART_LABELS[part] : String(n + 1);
                  const title = `${PART_LABELS[part]}: ${link.title}. ${partText(chain, part)}`;
                  return link.isCurrent ? (
                    <span
                      key={link.path}
                      aria-current="page"
                      title={title}
                      className="font-bold"
                    >
                      {label}
                    </span>
                  ) : (
                    <span key={link.path} title={title}>
                      <InitiativeLink path={link.path} className={LINK}>
                        {label}
                        <span className="sr-only">
                          : {link.title}. {partText(chain, part)}
                        </span>
                      </InitiativeLink>
                    </span>
                  );
                })}
              </span>
            </li>
          );
        })}
      </ol>
      <span className="at-text-support min-w-0">
        {page.slug !== chain.problem.slug && `${chain.problem.title} · `}
        {next ? (
          <InitiativeLink
            path={gapPath(chain, snapshot) ?? LIST_PATH}
            className="font-semibold underline underline-offset-2"
          >
            {next}
          </InitiativeLink>
        ) : (
          "Finished"
        )}
      </span>
    </nav>
  );
}

/** One line for each chain that the page belongs to, and what earlier plans did for it. */
export function ChainStrip({
  page,
  snapshot,
}: {
  readonly page: Page;
  readonly snapshot: ClientSnapshot;
}) {
  const chains = chainsOf(snapshot).filter((c) =>
    chainPages(c).some((p) => p.slug === page.slug),
  );
  const earlier = new Map(
    [
      ...chains.flatMap((c) => c.earlier),
      ...earlierWorkOf(page.slug, snapshot),
    ].map((e) => [e.iteration.id, e]),
  );
  if (chains.length === 0 && earlier.size === 0) return null;
  return (
    <div className="mb-2 space-y-1.5">
      {chains.map((chain) => (
        <ChainLine
          key={chain.problem.slug}
          chain={chain}
          page={page}
          snapshot={snapshot}
        />
      ))}
      <div
        data-atelier-component="earlier-plans"
        className="at-text-support text-xs empty:hidden"
      >
        <EarlierPlanLinks earlier={[...earlier.values()]} />
      </div>
    </div>
  );
}

/** The pages that a step carries out, as links. A page can also be in an iteration. */
export function CarriesOut({
  step,
  snapshot,
}: {
  readonly step: Pick<PlanStep, "carriesOut">;
  readonly snapshot: Pick<ClientSnapshot, "pages" | "iterations">;
}) {
  const slugs = step.carriesOut ?? [];
  if (slugs.length === 0) return null;
  const titleOf = (slug: string) =>
    [
      ...snapshot.pages,
      ...[...snapshot.iterations]
        .sort((a, b) => b.number - a.number)
        .flatMap(listIterationPages),
    ].find((p) => p.slug === slug)?.title;
  return (
    <p
      className="at-text-muted mt-1 text-[11px]"
      data-atelier-component="plan-step-pages"
    >
      Carries out:{" "}
      {slugs.map((slug, i) => {
        const title = titleOf(slug);
        return (
          <span key={slug}>
            {i > 0 && ", "}
            {title ? (
              <InitiativeLink
                path={`/pages/${slug}`}
                className="underline underline-offset-2"
              >
                {title}
              </InitiativeLink>
            ) : (
              `${slug} (not there any more)`
            )}
          </span>
        );
      })}
    </p>
  );
}
