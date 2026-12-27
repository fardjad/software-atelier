/** What the state of a grilling means. The browser and the operations both use this. */
import type { CollectionRecordsMap } from "../../model/index.ts";
import type { Grilling, GrillingPart, Question } from "./schemas.ts";

export const DEFAULT_ROUNDS = 5;

/** Not the slug alone, because a text that mentions the page would then link to the record. */
export const grillingIdOf = (page: string): string => `grill-${page}`;

export const grillingOf = (
  records: CollectionRecordsMap,
  page: string,
): Grilling | undefined =>
  records.grillings?.find((r) => r.id === grillingIdOf(page))
    ?.data as unknown as Grilling | undefined;

/** The questions of the last round that have no answer yet. */
export function openQuestions(
  grilling: Grilling,
  records: CollectionRecordsMap,
): readonly string[] {
  const asked = grilling.rounds.at(-1)?.questions ?? [];
  return asked.filter((id) => {
    const question = records.questions?.find((r) => r.id === id)?.data as
      | Partial<Question>
      | undefined;
    return question?.status === "open";
  });
}

/** Who does the next round. A fresh agent checks once the interview has nothing left to ask. */
export function nextPart({ rounds }: Grilling): GrillingPart {
  const last = rounds.at(-1);
  if (!last || last.questions.length > 0) return "interview";
  return last.by === "fresh" ? "interview" : "fresh";
}
