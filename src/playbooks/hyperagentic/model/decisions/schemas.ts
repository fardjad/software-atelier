import { z } from "zod";
import type {
  ActorRef,
  ChangeOrigin,
  PhaseId,
} from "../../../../model/index.ts";

export type ReversalCost = "cheap" | "one-way";
export type DecisionStatus = "proposed" | "accepted" | "replaced" | "removed";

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
  /** Whose words or whose click it is. Missing without a login. */
  readonly by?: ActorRef;
  /** When the user confirmed in the browser that this is right, after it was already accepted. */
  readonly confirmedAt?: string;
  readonly confirmedBy?: ActorRef;
}

export const approvalSchema = z.object({
  kind: z.enum(["comment", "question", "message", "quote", "button"]),
  id: z.string().optional(),
  quote: z.string().optional(),
  answeredIn: z.enum(["browser", "cli", "agent"]).optional(),
  at: z.string().optional(),
  confirmedAt: z.string().optional(),
  by: z.custom<ActorRef>().optional(),
  confirmedBy: z.custom<ActorRef>().optional(),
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

/** That the last page to which a decision or a question belonged was deleted. Atelier sets it. */
export interface Removal {
  readonly at: string;
  readonly by?: ActorRef;
  /** The title of the page. */
  readonly page: string;
  /** Where the user decided that. Only for a decision that was accepted. */
  readonly approval?: Approval;
}

const removalSchema = z.custom<Removal>().optional();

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
  /** Only on removed decisions, which stay because something still points to them. */
  readonly removal?: Removal;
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
  /** Who saved it first. Missing without a login. */
  readonly proposedBy?: ActorRef;
  readonly updatedAt: string;
}

export const decisionSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  verdict: z.string().min(1),
  rationale: z.string().default(""),
  reversalCost: z.enum(["cheap", "one-way"]).default("cheap"),
  status: z
    .enum(["proposed", "accepted", "replaced", "removed"])
    .default("proposed"),
  approval: approvalSchema.optional(),
  replacement: replacementSchema.optional(),
  removal: removalSchema,
  problems: z.array(z.string().trim().min(1)).optional(),
  noWork: z.boolean().optional(),
  noWorkApproval: approvalSchema.optional(),
  affectsNoPage: z.boolean().optional(),
  topic: z.string().trim().min(1).optional(),
  dependsOn: z.array(z.string()).default([]),
  linkedPhases: z.array(z.string()).default(["discuss"]),
  proposedBy: z.custom<ActorRef>().optional(),
  updatedAt: z.string().default(() => new Date().toISOString()),
});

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
  /** A removed one waits for no answer. It stays because something still points to it. */
  readonly status: "open" | "answered" | "removed";
  readonly removal?: Removal;
  readonly answer?: {
    readonly selectedOptionIds: readonly string[];
    readonly freeText: string;
    readonly answeredAt: string;
    readonly answeredIn?: ChangeOrigin;
    /** Whoever answered. Missing if there was no login then. */
    readonly by?: ActorRef;
    /** What the question said then, and what the selected options were called. */
    readonly prompt?: string;
    readonly selectedLabels?: readonly string[];
  };
  /** Who asked: `agent` is a built-in one, and `cli` one that the user runs. */
  readonly askedIn?: ChangeOrigin;
  readonly askedBy?: ActorRef;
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
  status: z.enum(["open", "answered", "removed"]).default("open"),
  removal: removalSchema,
  answer: z
    .object({
      selectedOptionIds: z.array(z.string()),
      freeText: z.string().default(""),
      answeredAt: z.string(),
      answeredIn: z.enum(["browser", "cli", "agent"]).optional(),
      by: z.custom<ActorRef>().optional(),
      prompt: z.string().optional(),
      selectedLabels: z.array(z.string()).optional(),
    })
    .optional(),
  askedIn: z.enum(["browser", "cli", "agent"]).optional(),
  askedBy: z.custom<ActorRef>().optional(),
  createdAt: z.string().default(() => new Date().toISOString()),
  updatedAt: z.string().optional(),
});
