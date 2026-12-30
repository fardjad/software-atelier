import type { Atelier } from "../../../../application/index.ts";
import type { Grilling } from "../../model/grilling/index.ts";
import { PLAN } from "../../model/plans/index.ts";

/** Steps lose the mark of what a grilling changed once the user sends the plan. */
export async function markPlanAsExecuted(
  atelier: Pick<Atelier, "getSnapshot" | "upsertRecord">,
): Promise<void> {
  const { records } = await atelier.getSnapshot();
  for (const { id, data } of records.grillings ?? []) {
    const grilling = data as unknown as Grilling;
    if (!grilling.dependsOn.includes(PLAN) || grilling.executedAt) continue;
    await atelier.upsertRecord(
      "grillings",
      { ...data, executedAt: new Date().toISOString() },
      id,
    );
  }
}
