import {
  type ActorRef,
  authoredBy,
  type Page,
  type PageType,
  type PhaseId,
  withUnixLineEnds,
} from "../../model/index.ts";

export interface PageInput {
  readonly slug: string;
  readonly phase: PhaseId;
  readonly pageType?: PageType;
  readonly order?: number;
  readonly parentSlug?: string | null;
  readonly dependsOn?: readonly string[];
  readonly title: string;
  readonly summary?: string;
  readonly guidance?: string;
  readonly body?: string;
}

/** Fills in everything the caller left out, with what the stored page has. */
export function preparePage(
  input: PageInput,
  existing: Page | undefined,
  actor: ActorRef | undefined,
): Page {
  const nextParent =
    input.parentSlug === null
      ? undefined
      : (input.parentSlug ?? existing?.parentSlug);
  const text = (given: string | undefined) =>
    given === undefined ? undefined : withUnixLineEnds(given);
  const guidance = text(input.guidance);
  const nextDeps =
    input.dependsOn !== undefined ? input.dependsOn : existing?.dependsOn;

  return {
    slug: input.slug,
    phase: input.phase,
    pageType: input.pageType ?? existing?.pageType ?? "note",
    order: input.order ?? existing?.order ?? 100,
    ...(nextParent ? { parentSlug: nextParent } : {}),
    ...(nextDeps && nextDeps.length > 0 ? { dependsOn: nextDeps } : {}),
    title: withUnixLineEnds(input.title),
    summary: text(input.summary) ?? existing?.summary ?? "",
    ...(guidance !== undefined
      ? guidance
        ? { guidance }
        : {}
      : existing?.guidance
        ? { guidance: existing.guidance }
        : {}),
    body: text(input.body) ?? existing?.body ?? "",
    updatedAt: new Date().toISOString(),
    ...authoredBy(actor, existing),
  };
}
