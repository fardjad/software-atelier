import type { Atelier } from "../../../../../../application/index.ts";

export type AnswerQuestionAtelier = Pick<
  Atelier,
  "runExclusive" | "getRecord" | "upsertRecord" | "isAwaited" | "emitSignal"
>;

/** True if this question is part of the current round, whether or not it can go on. */
export interface GrillingContinuation {
  resumeAfterAnswer(id: string): Promise<boolean>;
}
