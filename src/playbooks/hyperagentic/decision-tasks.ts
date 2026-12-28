import type {
  CollectionRecord,
  CollectionRecordsMap,
  NewTask,
  TaskSourceHandler,
} from "../../model/index.ts";
import type { Decision } from "./schemas.ts";

const DECISION_SOURCE = "decision";

/** A new verdict needs a new approval, so its time says which version of the decision it is. */
const sourceIdOf = (id: string, { approval }: Partial<Decision>): string =>
  `${id}@${approval?.at ?? ""}`;

const decisionOf = (
  sourceId: string,
  records: CollectionRecordsMap,
): CollectionRecord | undefined => {
  const id = sourceId.slice(0, sourceId.lastIndexOf("@"));
  return records.decisions?.find((r) => r.id === id);
};

/** The task to apply an accepted decision to the pages that it affects. */
export function decisionTask(
  { id, data }: CollectionRecord,
  agent?: string,
): NewTask {
  const { title = id } = data as Partial<Decision>;
  return {
    action: "apply-decision",
    phase: "discuss",
    target: { kind: "decision", id, label: title },
    message: `The user accepted the decision "${title}". Update the pages that it affects with the operation \`incorporate-decision\`, which also links them to the decision. If the decision does not name the problems that it is about, add their slugs to its \`problems\` first, and then read it again. Do not change anything else in it.`,
    source: { kind: DECISION_SOURCE, id: sourceIdOf(id, data) },
    ...(agent ? { chosenAgent: agent } : {}),
    metadata: { decisionId: id },
  };
}

/** Stops the work on a decision when it changes, and starts it again with the new version. */
export const decisionTasks: TaskSourceHandler = {
  kind: DECISION_SOURCE,
  withdrawnReason: "The decision changed or is no longer accepted.",
  wantsResult: (sourceId, records) => {
    const decision = decisionOf(sourceId, records);
    return (
      decision?.data.status === "accepted" &&
      sourceIdOf(decision.id, decision.data) === sourceId
    );
  },
  replacement: (sourceId, records) => {
    const decision = decisionOf(sourceId, records);
    return decision?.data.status === "accepted" ? decisionTask(decision) : null;
  },
  saveResult: async () => {},
};
