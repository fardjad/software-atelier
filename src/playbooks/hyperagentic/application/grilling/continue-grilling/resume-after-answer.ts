import { type Grilling, openQuestions } from "../../../model/grilling/index.ts";
import type { ResumeGrillingAtelier } from "./ports/atelier.ts";

export async function resumeAfterAnswer(
  atelier: ResumeGrillingAtelier,
  id: string,
): Promise<boolean> {
  const { records } = await atelier.getSnapshot();
  for (const { data } of records.grillings ?? []) {
    const grilling = data as unknown as Grilling;
    if (
      grilling.status !== "running" ||
      !grilling.rounds.at(-1)?.questions.includes(id)
    )
      continue;
    if (openQuestions(grilling, records).length === 0) {
      await atelier.runOperation("continue-grilling", { page: grilling.page });
    }
    return true;
  }
  return false;
}
