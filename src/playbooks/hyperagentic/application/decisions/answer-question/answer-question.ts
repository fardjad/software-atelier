import {
  DECISION_RULE,
  type Question,
  withAnswer,
} from "../../../model/decisions/index.ts";
import type {
  AnswerQuestionAtelier,
  GrillingContinuation,
} from "./ports/atelier.ts";

export interface AnswerInput {
  selectedOptionIds?: readonly string[];
  freeText?: string;
  emitSignal?: boolean;
  agent?: string;
}

export async function answerQuestion(
  atelier: AnswerQuestionAtelier,
  grilling: GrillingContinuation,
  id: string,
  body: AnswerInput,
) {
  return atelier.runExclusive(async () => {
    const existing = await atelier.getRecord("questions", id);
    if (!existing)
      return {
        error: `Question "${id}" not found`,
        kind: "not-found" as const,
      };
    const q = existing.data as unknown as Question;
    const updated = await atelier.upsertRecord(
      "questions",
      withAnswer(q, body.selectedOptionIds ?? [], body.freeText ?? ""),
      id,
    );
    // A grilling goes on with all answers of a round, and not with each one.
    if (await grilling.resumeAfterAnswer(id)) return updated;
    // Work that waits for this question gets the answer with its own task.
    if (
      body.emitSignal !== false &&
      !(await atelier.isAwaited("questions", id))
    ) {
      await atelier.emitSignal({
        signalTarget: "workspace",
        tasks: [
          {
            action: "answer-question",
            phase: q.phase,
            target: { kind: "question", id, label: q.title },
            announces: { collection: "questions", id },
            // An agent that the user runs knows why it asked. A built-in one would start over.
            ...(q.askedIn === "cli" ? { forExternalAgent: true } : {}),
            ...(body.agent ? { chosenAgent: body.agent } : {}),
            // Only recording a choice is simple. Own words can need more thought.
            ...(body.selectedOptionIds?.length && !body.freeText?.trim()
              ? { autoRule: "record-choice" }
              : {}),
            message: [
              [
                ...(body.selectedOptionIds?.length
                  ? [`Selected: ${body.selectedOptionIds.join(", ")}`]
                  : []),
                ...(body.freeText?.trim() ? [body.freeText.trim()] : []),
              ].join(" — ") || "Answered",
              `If you record this as a decision, link to the question in \`approval\`. ${DECISION_RULE}`,
            ].join("\n\n"),
            metadata: {
              selectedOptionIds: body.selectedOptionIds ?? [],
              freeText: body.freeText ?? "",
            },
          },
        ],
      });
    }
    return updated;
  });
}
