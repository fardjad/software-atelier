import { z } from "zod";
import type {
  ActorRef,
  OriginResult,
  RecordRef,
} from "../../../../model/index.ts";
import type { PlanMeasure } from "./measures.ts";

export type PlanStepStatus =
  "pending" | "in-progress" | "on-hold" | "waiting" | "done" | "blocked";

export interface PlanStep {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly status?: PlanStepStatus;
  readonly completedAt?: string;
  /** Who worked on it last, or changed how far it is. Missing if nobody did, or without a login. */
  readonly changedBy?: ActorRef;
  readonly note?: string;
  /** The record this step waits for, such as an open question. */
  readonly waitsFor?: RecordRef;
  readonly alsoWaitsFor?: readonly RecordRef[];
  /** The one kind of work that this step is. It decides which agent gets it. */
  readonly role?: string;
  /** The steps that have to be done first. */
  readonly dependsOn?: readonly string[];
  /** The slugs of the pages that the step carries out, usually problems. */
  readonly carriesOut?: readonly string[];
  /** What has to be true when the step is done. Commands are in backticks. */
  /** Optional explicit context group for bounded warm context reuse within an execution. */
  readonly contextGroup?: string;
  readonly acceptance?: readonly string[];
  /** What the last agent left for others. Its summary is the note. */
  readonly result?: Omit<OriginResult, "summary" | "resultFields" | "shown"> & {
    readonly checks?: readonly CheckResult[];
  };
  /** Set while the step is open again because of what a later step, such as a review, found. */
  readonly findings?: { readonly from: string; readonly text: string };
  /** Set on an archived step that an iteration already lists. */
  readonly inIteration?: true;
  /** Set on an archived step whose plan is over, because its page is in an iteration. */
  readonly planInIteration?: true;
  /** For a review: how often its findings go back by themselves, and each time that they did. */
  readonly rounds?: ReviewRounds;
}

export interface ReviewRounds {
  /** How many are allowed in one execution. After that, the user decides. */
  readonly max: number;
  /** Also those that the user sent back. */
  readonly sent: readonly {
    readonly at: string;
    readonly text: string;
    /** The ids of the steps that had to be corrected. */
    readonly about: readonly string[];
    readonly by?: ActorRef;
  }[];
}

/** One thing that has to be true when a step is done, and whether an agent found it to be. */
export interface CheckResult {
  readonly check: string;
  readonly result: "passed" | "failed" | "not-run";
  readonly note?: string;
}

export interface PlanCheck {
  readonly id: string;
  readonly label?: string;
  readonly description?: string;
  readonly command?: string;
  readonly kind: "invariant" | "fitness-function" | "acceptance" | "property";
}

export interface ExecutablePlan {
  readonly title: string;
  readonly intent: string;
  readonly constraints: readonly string[];
  readonly invariants: readonly string[];
  readonly steps: readonly PlanStep[];
  readonly archivedSteps?: readonly PlanStep[];
  readonly checks: readonly PlanCheck[];
  readonly measures: readonly PlanMeasure[];
  readonly reportInstruction: string;
  readonly updatedAt: string;
}

const planStepSchema = z.looseObject({
  id: z.string().min(1),
  title: z.string().min(1),
  description: z.string().default(""),
  status: z
    .enum(["pending", "in-progress", "on-hold", "waiting", "done", "blocked"])
    .default("pending"),
  completedAt: z.string().optional(),
  changedBy: z.custom<ActorRef>().optional(),
  note: z.string().optional(),
  waitsFor: z.object({ collection: z.string(), id: z.string() }).optional(),
  alsoWaitsFor: z
    .array(z.object({ collection: z.string(), id: z.string() }))
    .optional(),
  role: z.string().min(1).optional(),
  contextGroup: z.string().min(1).optional(),
  dependsOn: z.array(z.string().min(1)).optional(),
  carriesOut: z.array(z.string().min(1)).optional(),
  acceptance: z.array(z.string().min(1)).optional(),
  result: z
    .looseObject({
      next: z.string().optional(),
      changes: z
        .looseObject({
          files: z.array(z.string()),
          fileCount: z.number(),
          artifacts: z.array(z.string()),
          size: z.number(),
        })
        .optional(),
      checks: z
        .array(
          z.looseObject({
            check: z.string(),
            result: z.enum(["passed", "failed", "not-run"]),
            note: z.string().optional(),
          }),
        )
        .optional(),
      about: z.array(z.string()).optional(),
      taskId: z.string().optional(),
    })
    .optional(),
  findings: z.looseObject({ from: z.string(), text: z.string() }).optional(),
  rounds: z
    .looseObject({
      max: z.number().int().min(0),
      sent: z.array(
        z.looseObject({
          at: z.string(),
          text: z.string(),
          about: z.array(z.string()),
          by: z.custom<ActorRef>().optional(),
        }),
      ),
    })
    .optional(),
});

/**
 * Keeps fields that it does not know. Every save rewrites the whole plan, so a process with an
 * older version would otherwise delete what a newer one added.
 */
export const planSchema = z.looseObject({
  title: z.string().min(1),
  intent: z.string().default(""),
  constraints: z.array(z.string()).default([]),
  invariants: z.array(z.string()).default([]),
  steps: z.array(planStepSchema).default([]),
  archivedSteps: z.array(z.any()).optional(),
  checks: z
    .array(
      z.looseObject({
        id: z.string().min(1),
        label: z.string().optional(),
        description: z.string().optional(),
        command: z.string().optional(),
        kind: z
          .enum(["invariant", "fitness-function", "acceptance", "property"])
          .default("acceptance"),
      }),
    )
    .default([]),
  measures: z
    .array(
      z.looseObject({
        id: z.string().min(1),
        name: z.string().min(1),
        target: z.string().default(""),
        timeframe: z.string().default(""),
        dataSource: z.string().optional(),
        extractionTool: z.string().optional(),
      }),
    )
    .default([]),
  reportInstruction: z.string().default(""),
  updatedAt: z.string().default(() => new Date().toISOString()),
});

/**
 * Whether somebody writes a field, or whether it changes while the plan is executed. A grilling
 * compares only what somebody writes. A new field has to be listed here.
 */
export const WRITTEN_STEP_FIELDS = {
  // A step is found by its id, so a new one is another step.
  id: false,
  title: true,
  description: true,
  status: false,
  completedAt: false,
  changedBy: false,
  note: false,
  waitsFor: false,
  alsoWaitsFor: false,
  role: true,
  contextGroup: true,
  dependsOn: true,
  carriesOut: true,
  acceptance: true,
  result: false,
  findings: false,
  rounds: false,
} as const satisfies Record<keyof typeof planStepSchema.shape, boolean>;

/** The same for the plan itself. A grilling compares the steps one by one. */
export const WRITTEN_PLAN_FIELDS = {
  title: true,
  intent: true,
  constraints: true,
  invariants: true,
  steps: false,
  archivedSteps: false,
  checks: true,
  measures: true,
  reportInstruction: true,
  updatedAt: false,
} as const satisfies Record<keyof typeof planSchema.shape, boolean>;

export interface BuildReport {
  readonly status: "pending" | "passed" | "partial" | "blocked";
  readonly summary: string;
  readonly builtItems: readonly string[];
  readonly checkResults: readonly {
    readonly checkId: string;
    readonly passed: boolean;
    /** Set if nobody ran it. It did not pass then. */
    readonly notRun?: boolean;
    readonly details: string;
  }[];
  readonly blockers: readonly string[];
  readonly deviations: readonly string[];
  readonly remainingWork: readonly string[];
  readonly machineryImprovements: readonly string[];
  readonly updatedAt: string;
}

export const reportSchema = z.object({
  status: z
    .enum(["pending", "passed", "partial", "blocked"])
    .default("pending"),
  summary: z.string().default(""),
  builtItems: z.array(z.string()).default([]),
  checkResults: z
    .array(
      z
        .object({
          checkId: z.string(),
          passed: z.boolean(),
          notRun: z.boolean().optional(),
          details: z.string().default(""),
        })
        .refine((c) => !(c.passed && c.notRun), {
          message: "A check that did not run cannot have passed",
        }),
    )
    .default([]),
  blockers: z.array(z.string()).default([]),
  deviations: z.array(z.string()).default([]),
  remainingWork: z.array(z.string()).default([]),
  machineryImprovements: z.array(z.string()).default([]),
  updatedAt: z.string().default(() => new Date().toISOString()),
});
