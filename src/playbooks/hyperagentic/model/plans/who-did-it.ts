import type { ActorRef, CollectionRecord } from "../../../../model/index.ts";
import type { ExecutablePlan, PlanStep, ReviewRounds } from "./schemas.ts";

/** What changes when somebody works on a step. Without any of it, nobody did yet. */
const progressOf = (step: PlanStep | undefined): string =>
  JSON.stringify([
    step?.status === "pending" ? undefined : step?.status,
    step?.completedAt,
    step?.note,
    step?.waitsFor,
    step?.alsoWaitsFor,
    step?.result,
    step?.findings,
  ]);

type SentRound = ReviewRounds["sent"][number];

/**
 * Says who worked on each step and who sent the findings of a review back, whatever the caller
 * says about it.
 */
export function withPlanActors(
  data: Readonly<Record<string, unknown>>,
  previous: CollectionRecord | null,
  actor: ActorRef | undefined,
): Readonly<Record<string, unknown>> {
  const plan = data as unknown as ExecutablePlan;
  const stored = previous?.data as unknown as ExecutablePlan | undefined;
  const before = new Map(
    [...(stored?.archivedSteps ?? []), ...(stored?.steps ?? [])].map((s) => [
      s.id,
      s,
    ]),
  );
  const round = (sent: SentRound, old: SentRound | undefined): SentRound => {
    const { by: _claimed, ...rest } = sent;
    const isOld = old?.at === sent.at && old.text === sent.text;
    const by = isOld ? old.by : actor;
    return { ...rest, ...(by ? { by } : {}) };
  };
  const stamp = ({ changedBy: _claimed, ...step }: PlanStep): PlanStep => {
    const old = before.get(step.id);
    const changedBy =
      progressOf(old) === progressOf(step) ? old?.changedBy : actor;
    return {
      ...step,
      ...(changedBy ? { changedBy } : {}),
      ...(step.rounds
        ? {
            rounds: {
              ...step.rounds,
              sent: step.rounds.sent.map((s, i) =>
                round(s, old?.rounds?.sent[i]),
              ),
            },
          }
        : {}),
    };
  };
  return {
    ...data,
    steps: plan.steps.map(stamp),
    ...(plan.archivedSteps
      ? { archivedSteps: plan.archivedSteps.map(stamp) }
      : {}),
  };
}
