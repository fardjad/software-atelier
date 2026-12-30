import type { Decision } from "./schemas.ts";

/** The heading for decisions that nobody has sorted yet. It comes last. */
export const NO_TOPIC = "Without a topic";

export function topicOf(decision: Pick<Decision, "topic">): string {
  return decision.topic?.trim() || NO_TOPIC;
}

/** The decisions under the topic that they are about. Each list keeps its order. */
export function groupByTopic<T extends Pick<Decision, "topic">>(
  decisions: readonly T[],
): readonly { readonly topic: string; readonly decisions: readonly T[] }[] {
  const groups = Map.groupBy(decisions, topicOf);
  return [...groups]
    .map(([topic, list]) => ({ topic, decisions: list }))
    .sort((a, b) =>
      a.topic === NO_TOPIC
        ? 1
        : b.topic === NO_TOPIC
          ? -1
          : a.topic.localeCompare(b.topic),
    );
}
