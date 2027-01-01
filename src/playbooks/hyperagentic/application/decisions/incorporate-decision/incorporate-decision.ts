import { z } from "zod";
import {
  type ArtifactId,
  type DriftReason,
  isRecordedLink,
  isTaskFinal,
  type JsonSchema,
  type Operation,
  type OperationConflict,
  type OperationState,
  operationText,
  type PageEdit,
  pageArtifactId,
  recordArtifactId,
} from "../../../../../model/index.ts";
import {
  correctionOrigin,
  decisionOrigin,
  whyNotAccepted,
} from "../../../model/decisions/index.ts";
import type { IncorporateDecisionContext } from "./ports/context.ts";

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
  stillDrifted: z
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

function reasonsOf(state: OperationState, id: ArtifactId) {
  const node = state.drift.nodes.find((n) => n.id === id);
  return new Map<ArtifactId, DriftReason>(
    node?.driftReasons.map((r) => [r.upstreamId, r]),
  );
}

export const incorporateDecision: Operation = {
  name: "incorporate-decision",
  permission: "write",
  description:
    "Applies an accepted decision to the pages you list: edits them, links them to the decision, and reconciles them with it. It never edits a page you did not list. The decision should already name the slugs of its problems in `problems`.",
  input: z.toJSONSchema(inputSchema, { io: "input" }) as JsonSchema,
  output: z.toJSONSchema(outputSchema) as JsonSchema,
  text: operationText,

  run: async (raw, ctx: IncorporateDecisionContext) => {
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
    } else {
      const reason = whyNotAccepted(record.data);
      if (reason) conflicts.push({ on: decisionId, reason });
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
    if (!record || conflicts.length > 0) return { checked, conflicts };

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
    // Accept the decision, and what this operation changed. Anything else that was drifted before
    // stays drifted.
    const edited = await ctx.read();
    const alignments: Record<ArtifactId, readonly ArtifactId[]> = {};
    for (const slug of slugs) {
      const id = pageArtifactId(slug);
      const old = reasonsOf(before, id);
      alignments[id] = [
        decisionId,
        ...[...reasonsOf(edited, id).values()]
          .map((r) => r.upstreamId)
          .filter((upstreamId) => !old.has(upstreamId)),
      ];
    }
    await ctx.reconcile(alignments);
    // If the decision changes before this work is done, these are the pages that have its earlier
    // version.
    const version = edited.drift.nodes.find(
      (n) => n.id === decisionId,
    )?.contentHash;
    const full = decisionOrigin(record);
    const correction = correctionOrigin(record);
    // Record full-application edits on the full task.
    await ctx.noteSaved(
      full,
      result.saved.map((s) => s.id),
    );
    await ctx.noteAligned(
      full,
      version
        ? Object.fromEntries(
            slugs.map((slug) => [pageArtifactId(slug), version]),
          )
        : {},
    );
    // A correction task only owns its listed pages; do not attribute edits from an overlapping
    // full-application task to it.
    const openCorrections = (await ctx.listTasks()).filter(
      (t) =>
        t.origin?.kind === correction.kind &&
        t.origin.id === correction.id &&
        !isTaskFinal(t),
    );
    const scopedSlugs = openCorrections.some((t) =>
      Array.isArray(t.metadata?.earlierPages),
    )
      ? new Set(
          openCorrections.flatMap((t) =>
            Array.isArray(t.metadata?.earlierPages)
              ? (t.metadata.earlierPages as readonly string[])
              : [],
          ),
        )
      : null;
    const correctionSaved = scopedSlugs
      ? result.saved
          .filter((s) => scopedSlugs.has(s.id.replace(/^page:/, "")))
          .map((s) => s.id)
      : result.saved.map((s) => s.id);
    const correctionSlugs = scopedSlugs
      ? slugs.filter((slug) => scopedSlugs.has(slug))
      : slugs;
    if (correctionSaved.length > 0) {
      await ctx.noteSaved(correction, correctionSaved);
    }
    if (correctionSlugs.length > 0 && version) {
      await ctx.noteAligned(
        correction,
        Object.fromEntries(
          correctionSlugs.map((slug) => [pageArtifactId(slug), version]),
        ),
      );
    }

    const after = await ctx.read();
    const known = new Set(before.validation.issues.map((i) => i.message));
    const listed = new Set(slugs.map(pageArtifactId));
    return {
      checked,
      conflicts,
      data: {
        saved: result.saved,
        stillDrifted: slugs.flatMap((slug) => {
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
                  isRecordedLink(e) &&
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
