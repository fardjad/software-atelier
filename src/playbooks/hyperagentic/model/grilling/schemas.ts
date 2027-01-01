import { z } from "zod";
import type { ActorRef } from "../../../../model/index.ts";

export type GrillingPart = "interview" | "fresh";

/** A step of a plan, or a section of a page without one. A grilling keeps only a hash of it. */
export interface GrillingItem {
  /** The id of the step, or the heading of the section. */
  readonly id: string;
  readonly hash: string;
  /** Only for steps. A removed one cannot be looked up later. */
  readonly title?: string;
}

/** What a page and its plan looked like. */
export interface GrillingState {
  /** The steps in their order, or the sections. */
  readonly items: readonly GrillingItem[];
  /** For a plan: a hash of its other fields, and one of the text of its page. */
  readonly plan?: string;
  readonly text?: string;
}

/** Two hashes that differ. Without `before` it was added, and without `after` it was removed. */
export interface HashChange {
  readonly before?: string;
  readonly after?: string;
}

/** What differed between the start and the end of a round. */
export interface GrillingRoundChanges {
  readonly items: readonly (HashChange & {
    readonly id: string;
    /** The title of a removed step. */
    readonly title?: string;
  })[];
  /** The ids of the steps in their order. Only saved if the two lists differ. */
  readonly order?: {
    readonly before: readonly string[];
    readonly after: readonly string[];
  };
  readonly plan?: HashChange;
  readonly text?: HashChange;
}

export interface GrillingRound {
  /** `fresh` is a check by an agent that has not seen the page before. */
  readonly by: GrillingPart;
  /** Who did it. Missing without a login. */
  readonly actor?: ActorRef;
  readonly summary: string;
  /** What was wrong or missing. Without this and without questions, the round found nothing. */
  readonly found: readonly string[];
  /** What does not lead anyone who follows the page to a wrong result. */
  readonly minor?: readonly string[];
  /** The ids of the questions that the round asked the user. */
  readonly questions: readonly string[];
  readonly at: string;
  /** Missing in rounds from before Atelier compared. */
  readonly changes?: GrillingRoundChanges;
}

/** The last grilling of a page. It depends on the page, so it drifts if the page changes. */
export interface Grilling {
  readonly id: string;
  readonly page: string;
  readonly title: string;
  readonly phase: string;
  readonly dependsOn: readonly string[];
  /** `clear` means that a fresh agent found nothing. */
  readonly status: "running" | "clear" | "stopped";
  /** Why it stopped. `agent` means that an agent ended a round without saving it. */
  readonly reason?: "one-round" | "limit" | "user" | "agent";
  readonly repeat: boolean;
  readonly maxRounds: number;
  readonly note?: string;
  /** The agent that the user chose for the interview. */
  readonly agent?: string;
  /** The agent that the user chose for the checks with fresh eyes. */
  readonly freshAgent?: string;
  readonly startedAt: string;
  readonly startedBy?: ActorRef;
  readonly finishedAt?: string;
  /** When the plan was sent to be executed. Its steps lose the mark of what changed then. */
  readonly executedAt?: string;
  /** Questions of earlier grillings of this page that had no answer when this one started. */
  readonly earlierQuestions?: readonly string[];
  /** What the page looked like when the round that runs now was sent. */
  readonly start?: GrillingState & { readonly round: number };
  readonly rounds: readonly GrillingRound[];
}

const hashChange = z.object({
  before: z.string().optional(),
  after: z.string().optional(),
});

export const grillingSchema = z.object({
  id: z.string().min(1),
  page: z.string().min(1),
  title: z.string(),
  phase: z.string().min(1),
  dependsOn: z.array(z.string()).default([]),
  status: z.enum(["running", "clear", "stopped"]),
  reason: z.enum(["one-round", "limit", "user", "agent"]).optional(),
  repeat: z.boolean(),
  maxRounds: z.number().int().min(1).max(20),
  note: z.string().optional(),
  agent: z.string().optional(),
  freshAgent: z.string().optional(),
  startedAt: z.string(),
  startedBy: z.custom<ActorRef>().optional(),
  finishedAt: z.string().optional(),
  executedAt: z.string().optional(),
  earlierQuestions: z.array(z.string()).optional(),
  start: z
    .object({
      round: z.number().int().min(1),
      items: z.array(
        z.object({
          id: z.string(),
          hash: z.string(),
          title: z.string().optional(),
        }),
      ),
      plan: z.string().optional(),
      text: z.string().optional(),
    })
    .optional(),
  rounds: z
    .array(
      z.object({
        by: z.enum(["interview", "fresh"]),
        actor: z.custom<ActorRef>().optional(),
        summary: z.string(),
        found: z.array(z.string()),
        minor: z.array(z.string()).optional(),
        questions: z.array(z.string()),
        at: z.string(),
        changes: z
          .object({
            items: z.array(
              hashChange.extend({
                id: z.string(),
                title: z.string().optional(),
              }),
            ),
            order: z
              .object({
                before: z.array(z.string()),
                after: z.array(z.string()),
              })
              .optional(),
            plan: hashChange.optional(),
            text: hashChange.optional(),
          })
          .optional(),
      }),
    )
    .default([]),
});
