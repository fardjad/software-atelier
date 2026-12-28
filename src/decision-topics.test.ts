import { expect, test } from "bun:test";
import {
  groupByTopic,
  NO_TOPIC,
} from "./playbooks/hyperagentic/decision-topics.ts";

test("decisions without a topic come last", () => {
  const groups = groupByTopic([
    { id: 1 },
    { id: 2, topic: "Signals" },
    { id: 3, topic: "Models" },
    { id: 4, topic: "Signals" },
  ]);
  expect(groups.map((g) => [g.topic, g.decisions.map((d) => d.id)])).toEqual([
    ["Models", [3]],
    ["Signals", [2, 4]],
    [NO_TOPIC, [1]],
  ]);
});
