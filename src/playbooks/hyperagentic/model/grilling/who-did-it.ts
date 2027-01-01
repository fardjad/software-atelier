import type { ActorRef, CollectionRecord } from "../../../../model/index.ts";
import type { Grilling, GrillingRound } from "./schemas.ts";

/** Says who started a grilling and who did each round, whatever the caller says about it. */
export function withGrillingActors(
  data: Readonly<Record<string, unknown>>,
  previous: CollectionRecord | null,
  actor: ActorRef | undefined,
): Readonly<Record<string, unknown>> {
  const { startedBy: _claimed, ...grilling } = data as unknown as Grilling;
  const stored = previous?.data as unknown as Grilling | undefined;
  // Another grilling of the page replaces this one, so its record can be older.
  const old = stored?.startedAt === grilling.startedAt ? stored : undefined;
  const startedBy = old ? old.startedBy : actor;
  const stamp = (
    { actor: _said, ...round }: GrillingRound,
    i: number,
  ): GrillingRound => {
    const same = old?.rounds[i]?.at === round.at ? old.rounds[i] : undefined;
    const by = same ? same.actor : actor;
    return { ...round, ...(by ? { actor: by } : {}) };
  };
  return {
    ...grilling,
    ...(startedBy ? { startedBy } : {}),
    rounds: grilling.rounds.map(stamp),
  };
}
