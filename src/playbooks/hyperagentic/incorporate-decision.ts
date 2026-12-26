import { z } from "zod";
import {
  type ArtifactId,
  type JsonSchema,
  type Operation,
  type OperationConflict,
  type OperationState,
  type PageEdit,
  pageArtifactId,
  recordArtifactId,
  type StaleReason,
} from "../../model/index.ts";

const inputSchema = z.strictObject({
  decision: z.string().min(1).describe("The id of an accepted decision"),
  revision: z.string().min(1).describe("The revision of the decision you read"),
  pages: z
    .array(z.looseObject({ slug: z.string().min(1) }))
    .default([])
    .describe(
      "The pages to change, each with its `slug`, its `revision`, and the same edits as in `apply-change-set`",
    ),
  unchanged: z
    .array(z.string().min(1))
    .default([])
    .describe(
      "Slugs of pages that depend on the decision and that you checked, but that need no change",
    ),
});

const outputSchema = z.object({
  saved: z
    .array(z.object({ id: z.string(), revision: z.string() }))
    .describe("The saved pages, with their new revisions"),
  stillOutdated: z
    .array(z.object({ page: z.string(), because: z.array(z.string()) }))
    .describe("Listed pages that something else had changed before"),
  notListed: z
    .array(z.string())
    .describe(
      "Other pages that link to the decision. Check whether they need a change.",
    ),
  newIssues: z
    .array(z.string())
    .describe("Validation issues that were not there before"),
});

const isLink = (edge: { readonly kind: string }) => edge.kind !== "phase-flow";

function reasonsOf(state: OperationState, id: ArtifactId) {
  const node = state.drift.nodes.find((n) => n.id === id);
  return new Map<ArtifactId, StaleReason>(
    node?.staleReasons.map((r) => [r.upstreamId, r]),
  );
}

/** Everything this artifact depends on, directly or not. */
function upstreamsOf(state: OperationState, id: ArtifactId): Set<ArtifactId> {
  const found = new Set<ArtifactId>();
  const queue = [id];
  for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
    for (const edge of state.drift.edges) {
      if (edge.to !== next || found.has(edge.from)) continue;
      found.add(edge.from);
      queue.push(edge.from);
    }
  }
  return found;
}

export const incorporateDecision: Operation = {
  name: "incorporate-decision",
  description:
    "Applies an accepted decision to the pages you list: edits them, links them to the decision, and aligns them with it. It never edits a page you did not list.",
  input: z.toJSONSchema(inputSchema, { io: "input" }) as JsonSchema,
  output: z.toJSONSchema(outputSchema) as JsonSchema,

  run: async (raw, ctx) => {
    const parsed = inputSchema.safeParse(raw);
    if (!parsed.success) {
      throw new Error(
        `The input is not valid.\n${z.prettifyError(parsed.error)}`,
      );
    }
    const { decision, revision, unchanged } = parsed.data;
    const edits = parsed.data.pages as readonly PageEdit[];
    const before = await ctx.read();
    const decisionId = recordArtifactId("decisions", decision);
    const slugs = [...edits.map((p) => p.slug), ...unchanged];
    const checked = [
      `${decisionId} is accepted and has the revision you read`,
      ...slugs.map((slug) => pageArtifactId(slug)),
    ];

    const conflicts: OperationConflict[] = [];
    const record = before.records.decisions?.find((r) => r.id === decision);
    if (!record) {
      conflicts.push({ on: decisionId, reason: "It does not exist." });
    } else if (record.revision !== revision) {
      conflicts.push({
        on: decisionId,
        reason: "It changed since you read it. Read it again.",
        ...(record.revision ? { currentRevision: record.revision } : {}),
      });
    } else if (record.data.status !== "accepted") {
      conflicts.push({
        on: decisionId,
        reason: "It is only proposed. The user has to accept it first.",
      });
    }
    if (slugs.length === 0) {
      conflicts.push({ on: "pages", reason: "List at least one page." });
    }
    for (const slug of unchanged) {
      const reason = edits.some((p) => p.slug === slug)
        ? "It is listed as changed and as unchanged."
        : before.pages.some((p) => p.slug === slug)
          ? null
          : "It does not exist.";
      if (reason) conflicts.push({ on: pageArtifactId(slug), reason });
    }
    if (conflicts.length > 0) return { checked, conflicts };

    // The short id is easier to read, unless something else has the same one.
    const taken =
      before.pages.some((p) => p.slug === decision) ||
      Object.entries(before.records).some(
        ([name, list]) =>
          name !== "decisions" && list.some((r) => r.id === decision),
      );
    const link = taken ? decisionId : decision;
    const withLink = (
      slug: string,
      dependsOn: readonly string[] | undefined,
    ) => {
      const current =
        dependsOn ?? before.pages.find((p) => p.slug === slug)?.dependsOn ?? [];
      return current.includes(decision) || current.includes(decisionId)
        ? current
        : [...current, link];
    };
    const result = await ctx.applyChangeSet({
      pages: [
        ...edits.map((p) => ({
          ...p,
          dependsOn: withLink(p.slug, p.dependsOn),
        })),
        ...unchanged.flatMap((slug) => {
          const page = before.pages.find((p) => p.slug === slug);
          const dependsOn = withLink(slug, undefined);
          return !page?.revision || dependsOn === page.dependsOn
            ? []
            : [{ slug, revision: page.revision, dependsOn }];
        }),
      ],
    });
    if (result.conflicts.length > 0) {
      return { checked, conflicts: result.conflicts };
    }

    // Accept the decision, what a page depends on only since it does so through the decision, and
    // what this operation changed. Anything else that was outdated before stays outdated.
    const edited = await ctx.read();
    const throughDecision = upstreamsOf(edited, decisionId);
    const alignments: Record<ArtifactId, readonly ArtifactId[]> = {};
    for (const slug of slugs) {
      const id = pageArtifactId(slug);
      const old = reasonsOf(before, id);
      alignments[id] = [
        decisionId,
        ...[...reasonsOf(edited, id).values()]
          .filter(
            ({ upstreamId }) =>
              !old.has(upstreamId) ||
              (old.get(upstreamId)?.isNew && throughDecision.has(upstreamId)),
          )
          .map((r) => r.upstreamId),
      ];
    }
    await ctx.align(alignments);

    const after = await ctx.read();
    const known = new Set(before.validation.issues.map((i) => i.message));
    const listed = new Set(slugs.map(pageArtifactId));
    return {
      checked,
      conflicts,
      data: {
        saved: result.saved,
        stillOutdated: slugs.flatMap((slug) => {
          const reasons = [...reasonsOf(after, pageArtifactId(slug)).keys()];
          return reasons.length > 0 ? [{ page: slug, because: reasons }] : [];
        }),
        notListed: after.pages
          .map((p) => p.slug)
          .filter(
            (slug) =>
              !listed.has(pageArtifactId(slug)) &&
              after.drift.edges.some(
                (e) =>
                  isLink(e) &&
                  e.from === decisionId &&
                  e.to === pageArtifactId(slug),
              ),
          ),
        newIssues: after.validation.issues
          .filter((i) => !known.has(i.message))
          .map((i) => i.message),
      },
    };
  },
};
