/** Pages that a Playbook groups across phases, and the pages that the user can archive early. */
import type {
  AlignmentEvalContext,
  AlignmentPolicy,
  PageGrouping,
} from "./alignment.ts";
import type { Page, PageState } from "./initiative.ts";
import { staysInPhase } from "./templates.ts";

/** Null if the Playbook does not group pages. A slug that is no page is left out. */
export function derivePageGrouping(
  policy: AlignmentPolicy | undefined,
  ctx: AlignmentEvalContext,
): PageGrouping | null {
  const grouping = policy?.groupPages?.(ctx);
  if (!grouping) return null;
  const exists = new Set(ctx.pages.map((p) => p.slug));
  return {
    ...grouping,
    groups: grouping.groups.map((g) => ({
      ...g,
      pages: g.pages.filter((slug) => exists.has(slug)),
    })),
  };
}

/**
 * The slugs of the pages that the user can add to an iteration although they are not settled.
 * Pages of a type that always stays are not among them.
 */
export function deriveAddablePages(
  policy: AlignmentPolicy | undefined,
  ctx: AlignmentEvalContext,
  pageStates: Readonly<Record<string, PageState>>,
): readonly string[] {
  const allowed = new Set(policy?.listAddablePages?.(ctx));
  const canBeAdded = (page: Page) =>
    allowed.has(page.slug) &&
    pageStates[page.slug] !== "settled" &&
    !staysInPhase(page, ctx.playbook?.templates ?? []);
  return ctx.pages.filter(canBeAdded).map((p) => p.slug);
}
