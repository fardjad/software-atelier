import type { Iteration } from "../../../../../model/index.ts";
import {
  type ArchivedPlanWork,
  type ExecutablePlan,
  withoutArchivedSteps,
} from "../../../model/plans/index.ts";
import type { EditPlanAtelier } from "./ports/atelier.ts";

export async function archiveDone(
  atelier: Pick<EditPlanAtelier, "runExclusive" | "getRecord" | "upsertRecord">,
) {
  return atelier.runExclusive(async () => {
    const rec = await atelier.getRecord("plan", "default");
    if (!rec) return { error: "No Plan saved", kind: "not-found" as const };
    const plan = rec.data as unknown as ExecutablePlan;
    const now = new Date().toISOString();
    const done = plan.steps.filter((s) => (s.status ?? "pending") === "done");
    const remaining = plan.steps.filter(
      (s) => (s.status ?? "pending") !== "done",
    );
    const archivedSteps = [
      ...(plan.archivedSteps ?? []),
      ...done.map((s) => ({ ...s, completedAt: s.completedAt ?? now })),
    ];
    const saved = await atelier.upsertRecord(
      "plan",
      {
        ...(plan as unknown as Record<string, unknown>),
        steps: remaining,
        archivedSteps,
        updatedAt: now,
      },
      "default",
    );
    return { archivedCount: done.length, plan: saved };
  });
}

export async function pruneArchived(
  atelier: EditPlanAtelier,
  archiveOf: (iterations: readonly Iteration[]) => ArchivedPlanWork,
) {
  return atelier.runExclusive(async () => {
    const rec = await atelier.getRecord("plan", "default");
    if (!rec) return { error: "No Plan saved", kind: "not-found" as const };
    const plan = rec.data as unknown as ExecutablePlan;
    const { pages, iterations } = await atelier.getSnapshot();
    const next = withoutArchivedSteps(plan, pages, archiveOf(iterations));
    const saved = await atelier.upsertRecord(
      "plan",
      { ...next, updatedAt: new Date().toISOString() },
      "default",
    );
    const kept = next.archivedSteps?.length ?? 0;
    return { ok: true, kept, plan: saved };
  });
}
