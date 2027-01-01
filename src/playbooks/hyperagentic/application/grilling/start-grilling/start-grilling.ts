import { z } from "zod";
import {
  type CollectionRecordsMap,
  type Iteration,
  type Page,
  pageArtifactId,
} from "../../../../../model/index.ts";
import {
  allOpenQuestions,
  DEFAULT_ROUNDS,
  type Grilling,
  grillingIdOf,
  grillingOf,
  roundTask,
} from "../../../model/grilling/index.ts";
import { PLAN } from "../../../model/plans/index.ts";
import { startingRound } from "../grilling-changes.ts";
import {
  conflict,
  define,
  pageInput,
  save,
  sentOutput,
} from "../round-operation.ts";
import type { StartGrillingContext } from "./ports/context.ts";

/** `whyOver` says why nobody can change what a page is about any more. */
export const startGrilling = (
  whyOver: (page: Page, iterations: readonly Iteration[]) => string | null,
) =>
  define(
    "start-grilling",
    { permission: "send-work", saves: ["grillings", "questions"] },
    "Starts to grill a page in rounds, until a fresh agent finds nothing that matters. Use it only if the user asks for it.",
    z.strictObject({
      page: pageInput,
      repeat: z.boolean().default(true).describe("False for a single round"),
      maxRounds: z.number().int().min(1).max(20).default(DEFAULT_ROUNDS),
      note: z.string().optional().describe("What to look at"),
      agent: z.string().optional().describe("The agent that asks and corrects"),
      freshAgent: z
        .string()
        .optional()
        .describe("The agent that checks the page with fresh eyes"),
    }),
    sentOutput,
    async (
      { page: slug, repeat, maxRounds, note, agent, freshAgent },
      ctx: StartGrillingContext,
    ) => {
      const snapshot = await ctx.read();
      const { pages, records, iterations } = snapshot;
      const page = pages.find((p) => p.slug === slug);
      if (!page) return conflict(slug, "This page does not exist.");
      const over = whyOver(page, iterations);
      if (over) return conflict(slug, over);
      const before = grillingOf(records, slug);
      if (before?.status === "running") {
        return conflict(slug, "This page is being grilled already.");
      }
      // The new record replaces the old one, and these questions still belong to the page.
      const earlierQuestions = before ? allOpenQuestions(before, records) : [];
      const grilling: Grilling = startingRound(
        {
          id: grillingIdOf(slug),
          page: slug,
          title: page.title,
          phase: page.phase,
          dependsOn: dependenciesOf(page, records),
          status: "running",
          repeat,
          maxRounds,
          ...(note?.trim() ? { note: note.trim() } : {}),
          ...(agent ? { agent } : {}),
          ...(freshAgent ? { freshAgent } : {}),
          startedAt: new Date().toISOString(),
          ...(earlierQuestions.length > 0 ? { earlierQuestions } : {}),
          rounds: [],
        },
        snapshot,
      );
      const conflicts = await save(ctx, grilling);
      if (conflicts.length > 0) return { checked: [], conflicts };
      const sent = await ctx.sendTask(roundTask(grilling, records));
      return { checked: ["The page exists"], conflicts: [], data: { sent } };
    },
  );

/** The steps of a plan are in a record next to its page. */
const dependenciesOf = (page: Page, records: CollectionRecordsMap) => [
  pageArtifactId(page.slug),
  ...(page.pageType === "executable-plan" && records.plan?.length
    ? [PLAN]
    : []),
];
