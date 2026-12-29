import { z } from "zod";
import type {
  ChangeOrigin,
  OriginResult,
  PhaseId,
  RecordRef,
} from "../../model/index.ts";

// --- Decisions ---
export type ReversalCost = "cheap" | "one-way";
export type DecisionStatus = "proposed" | "accepted" | "replaced";

/** What the user said when they accepted a decision. */
export interface Approval {
  /** `button` means that the user accepted the decision in the browser. */
  readonly kind: "comment" | "question" | "message" | "quote" | "button";
  /** The comment, the question, or the message in a console. */
  readonly id?: string;
  /** A copy of the words of the user. */
  readonly quote?: string;
  /** Where the question was answered. An answer from the CLI was reported by an agent. */
  readonly answeredIn?: ChangeOrigin;
  readonly at?: string;
  /** When the user confirmed in the browser that this is right, after it was already accepted. */
  readonly confirmedAt?: string;
}

export const approvalSchema = z.object({
  kind: z.enum(["comment", "question", "message", "quote", "button"]),
  id: z.string().optional(),
  quote: z.string().optional(),
  answeredIn: z.enum(["browser", "cli", "agent"]).optional(),
  at: z.string().optional(),
  confirmedAt: z.string().optional(),
}) as z.ZodType<Approval>;

/** Why a decision no longer applies. It has at least one of `by` and `reason`. */
export interface Replacement {
  /** The decisions that apply instead. */
  readonly by?: readonly string[];
  /** Says why, for example if it was only about work that is finished. */
  readonly reason?: string;
  /** What the user said when they replaced it. */
  readonly approval: Approval;
}

const replacementSchema = z.object({
  by: z.array(z.string().min(1)).optional(),
  reason: z.string().optional(),
  approval: approvalSchema.optional(),
});

export interface Decision {
  readonly id: string;
  readonly title: string;
  readonly verdict: string;
  readonly rationale: string;
  readonly reversalCost: ReversalCost;
  readonly status: DecisionStatus;
  /** Missing on decisions that were accepted before approvals were recorded. */
  readonly approval?: Approval;
  /** Only on replaced decisions. */
  readonly replacement?: Replacement;
  /** The slugs of the problems that this decision is about. */
  readonly problems?: readonly string[];
  /** True if these problems need no work, so their chains end with this decision. */
  readonly noWork?: boolean;
  /** Only if `noWork` or one of its problems was added after the decision was accepted. */
  readonly noWorkApproval?: Approval;
  /** Set if no page has to mention this decision. The rationale says why. */
  readonly affectsNoPage?: boolean;
  /** What it is about, such as "Signals and tasks". The list of decisions is grouped by it. */
  readonly topic?: string;
  readonly dependsOn: readonly string[];
  readonly linkedPhases: readonly PhaseId[];
  readonly updatedAt: string;
}

export const decisionSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  verdict: z.string().min(1),
  rationale: z.string().default(""),
  reversalCost: z.enum(["cheap", "one-way"]).default("cheap"),
  status: z.enum(["proposed", "accepted", "replaced"]).default("proposed"),
  approval: approvalSchema.optional(),
  replacement: replacementSchema.optional(),
  problems: z.array(z.string().trim().min(1)).optional(),
  noWork: z.boolean().optional(),
  noWorkApproval: approvalSchema.optional(),
  affectsNoPage: z.boolean().optional(),
  topic: z.string().trim().min(1).optional(),
  dependsOn: z.array(z.string()).default([]),
  linkedPhases: z.array(z.string()).default(["discuss"]),
  updatedAt: z.string().default(() => new Date().toISOString()),
});

// --- Chains ---
/** What only somebody can say about the chain of a problem. Atelier works out everything else. */
export interface Chain {
  /** `chain-` and the slug, because a text that names a record by its id depends on it. */
  readonly id: string;
  /** The slug of the page that describes the problem. */
  readonly problem: string;
  /** Missing as long as nobody said it. */
  readonly needsModel?: boolean;
  readonly updatedAt: string;
}

export const chainIdOf = (problem: string): string => `chain-${problem}`;

export const chainSchema = z.object({
  id: z.string().min(1),
  problem: z.string().trim().min(1),
  needsModel: z.boolean().optional(),
  updatedAt: z.string().default(() => new Date().toISOString()),
});

// --- Questions ---
export type QuestionKind =
  | "single-choice"
  | "multi-choice"
  | "diagram-compare"
  | "tradeoff"
  | "free-text";

export interface QuestionOption {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
  readonly diagramId?: string;
  readonly recommended?: boolean;
}

export interface Question {
  readonly id: string;
  readonly phase: PhaseId;
  readonly title: string;
  readonly prompt: string;
  readonly kind: QuestionKind;
  readonly reversalCost: "cheap" | "one-way";
  readonly options: readonly QuestionOption[];
  readonly status: "open" | "answered";
  readonly answer?: {
    readonly selectedOptionIds: readonly string[];
    readonly freeText: string;
    readonly answeredAt: string;
    readonly answeredIn?: ChangeOrigin;
  };
  /** Who asked: `agent` is a built-in one, and `cli` one that the user runs. */
  readonly askedIn?: ChangeOrigin;
  readonly createdAt: string;
  readonly updatedAt?: string;
}

export const questionSchema = z.object({
  id: z.string().min(1),
  phase: z.string().min(1).default("discuss"),
  title: z.string().min(1),
  prompt: z.string().default(""),
  kind: z
    .enum([
      "single-choice",
      "multi-choice",
      "diagram-compare",
      "tradeoff",
      "free-text",
    ])
    .default("single-choice"),
  reversalCost: z.enum(["cheap", "one-way"]).default("cheap"),
  options: z
    .array(
      z.object({
        id: z.string().min(1),
        label: z.string().min(1),
        description: z.string().optional(),
        diagramId: z.string().optional(),
        recommended: z.boolean().optional(),
      }),
    )
    .default([]),
  status: z.enum(["open", "answered"]).default("open"),
  answer: z
    .object({
      selectedOptionIds: z.array(z.string()),
      freeText: z.string().default(""),
      answeredAt: z.string(),
      answeredIn: z.enum(["browser", "cli", "agent"]).optional(),
    })
    .optional(),
  askedIn: z.enum(["browser", "cli", "agent"]).optional(),
  createdAt: z.string().default(() => new Date().toISOString()),
  updatedAt: z.string().optional(),
});

// --- Glossary ---
export interface GlossaryTerm {
  readonly id: string;
  readonly area: string;
  readonly term: string;
  readonly definition: string;
  readonly aliases: readonly string[];
  readonly invariants: readonly string[];
  readonly updatedAt: string;
}

export const glossarySchema = z.object({
  id: z.string().min(1),
  area: z.string().default("core"),
  term: z.string().min(1),
  definition: z.string().min(1),
  aliases: z.array(z.string()).default([]),
  invariants: z.array(z.string()).default([]),
  updatedAt: z.string().default(() => new Date().toISOString()),
});

// --- Diagrams ---
export type DiagramKind = "svg-declarative" | "mermaid";

export interface DiagramRegion {
  readonly id: string;
  readonly label: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly tone?: "neutral" | "accent" | "warning" | "success";
}

export interface DiagramNode {
  readonly id: string;
  readonly label: string;
  readonly subtitle?: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly tone?: "neutral" | "accent" | "warning" | "success";
}

export interface DiagramEdge {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly label?: string;
  readonly dashed?: boolean;
}

export interface DeclarativeSvgSpec {
  readonly viewBox: { readonly width: number; readonly height: number };
  readonly regions: readonly DiagramRegion[];
  readonly nodes: readonly DiagramNode[];
  readonly edges: readonly DiagramEdge[];
}

export interface Diagram {
  readonly id: string;
  readonly phase: PhaseId;
  readonly title: string;
  readonly description: string;
  readonly kind: DiagramKind;
  readonly svgSpec?: DeclarativeSvgSpec;
  readonly mermaidSource?: string;
  readonly updatedAt: string;
}

export const diagramSchema = z.object({
  id: z.string().min(1),
  phase: z.string().min(1).default("model"),
  title: z.string().min(1),
  description: z.string().default(""),
  kind: z.enum(["svg-declarative", "mermaid"]).default("svg-declarative"),
  svgSpec: z
    .object({
      viewBox: z.object({ width: z.number(), height: z.number() }),
      regions: z.array(z.any()).default([]),
      nodes: z.array(z.any()).default([]),
      edges: z.array(z.any()).default([]),
    })
    .optional(),
  mermaidSource: z.string().optional(),
  updatedAt: z.string().default(() => new Date().toISOString()),
});

// --- Sources ---
export interface SourceAttachment {
  readonly id: string;
  readonly name: string;
  readonly mimeType: string;
  readonly size: number;
  readonly dataUrl: string;
}

export interface Source {
  readonly id: string;
  readonly title: string;
  readonly kind: "note" | "link" | "upload" | "agent-fetch" | "hypothesis";
  readonly content: string;
  readonly url?: string;
  readonly attachments?: readonly SourceAttachment[];
  readonly addedAt: string;
  readonly updatedAt?: string;
}

export const sourceSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  kind: z
    .enum(["note", "link", "upload", "agent-fetch", "hypothesis"])
    .default("note"),
  content: z.string().default(""),
  url: z.string().optional(),
  attachments: z.array(z.any()).optional(),
  addedAt: z.string().default(() => new Date().toISOString()),
  updatedAt: z.string().optional(),
});

// --- Executable Plan & Build Report ---
export type PlanStepStatus =
  "pending" | "in-progress" | "on-hold" | "waiting" | "done" | "blocked";

export interface PlanStep {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly status?: PlanStepStatus;
  readonly completedAt?: string;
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

export interface PlanMeasure {
  readonly id: string;
  readonly name: string;
  readonly target: string;
  readonly timeframe: string;
  readonly dataSource?: string;
  readonly extractionTool?: string;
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

// --- Grilling ---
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
