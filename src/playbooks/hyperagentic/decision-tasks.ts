import {
  type CollectionRecord,
  type CollectionRecordsMap,
  type InitiativeDriftReport,
  isTaskFinal,
  type NewTask,
  type Page,
  pageArtifactId,
  recordArtifactId,
  type Task,
  type TaskSource,
  type TaskSourceHandler,
} from "../../model/index.ts";
import type { Decision } from "./schemas.ts";

const DECISION_SOURCE = "decision";
/** A source of its own, so that applying the decision later is separate work. */
const CORRECTION_SOURCE = "decision-correction";

/** A new verdict needs a new approval, so its time says which version of the decision it is. */
const sourceIdOf = (id: string, { approval }: Partial<Decision>): string =>
  `${id}@${approval?.at ?? ""}`;

const decisionIdOf = (sourceId: string): string =>
  sourceId.slice(0, sourceId.lastIndexOf("@"));

/** The source of the task that applies this version of a decision. */
export const decisionSource = ({
  id,
  data,
}: Pick<CollectionRecord, "id" | "data">): TaskSource => ({
  kind: DECISION_SOURCE,
  id: sourceIdOf(id, data),
});

/** The source of the task that corrects pages with an earlier version of this one. */
export const correctionSource = ({
  id,
  data,
}: Pick<CollectionRecord, "id" | "data">): TaskSource => ({
  kind: CORRECTION_SOURCE,
  id: sourceIdOf(id, data),
});

/** True if a task of this source is not finished yet. */
export const hasOpenTask = (
  tasks: readonly Task[],
  { kind, id }: TaskSource,
): boolean =>
  tasks.some(
    (t) => t.source?.kind === kind && t.source.id === id && !isTaskFinal(t),
  );

/**
 * The slugs of the pages that still have an earlier version of a decision, which work put there
 * that stopped before it was done. A page counts as long as it is drifted because of the decision,
 * and was last reconciled with what such work reconciled it with. Work that was sent later and got
 * done for the page, or that reconciled it with the same version, takes care of it.
 */
export function pagesWithEarlierVersion(
  decision: string,
  state: {
    readonly tasks: readonly Task[];
    readonly pages: readonly Page[];
    readonly drift: InitiativeDriftReport;
  },
): readonly string[] {
  const on = recordArtifactId("decisions", decision);
  const work = state.tasks.filter(
    ({ source }) =>
      (source?.kind === DECISION_SOURCE ||
        source?.kind === CORRECTION_SOURCE) &&
      decisionIdOf(source.id) === decision,
  );
  // Most decisions have no tasks, and the list of decisions asks this for each one.
  if (work.length === 0) return [];
  return state.pages.flatMap(({ slug }) => {
    const page = pageArtifactId(slug);
    const has = state.drift.nodes
      .find((n) => n.id === page)
      ?.driftReasons.find((r) => r.upstreamId === on)?.reconciled;
    if (!has) return [];
    const finished = (stopped: Task, at: number) =>
      work.some(
        (done, i) =>
          done.status === "done" &&
          done.aligned?.[page] !== undefined &&
          (i > at ||
            (done.source?.id === stopped.source?.id &&
              done.aligned[page] === has)),
      );
    const left = work.some(
      (task, i) =>
        task.status !== "done" &&
        task.aligned?.[page] === has &&
        !finished(task, i),
    );
    return left ? [slug] : [];
  });
}

const PROBLEMS =
  "If the decision does not name the problems that it is about, add their slugs to its `problems` first, and then read it again. Do not change anything else in it.";

const listed = (slugs: readonly string[]): string =>
  slugs.map((slug) => `\`${slug}\``).join(", ");

/**
 * The one rule for what is sent for an accepted decision. It is all of the work only if somebody
 * asks for that. Otherwise it is the correction of the pages with an earlier version, or nothing.
 */
export function decisionTask(
  decision: CollectionRecord,
  {
    earlier,
    earlierOnly,
    agent,
  }: {
    readonly earlier: readonly string[];
    readonly earlierOnly: boolean;
    readonly agent?: string | undefined;
  },
): NewTask | null {
  if (earlierOnly && earlier.length === 0) return null;
  const { id, data } = decision;
  const { title = id } = data as Partial<Decision>;
  const accepted = `The user accepted the decision "${title}".`;
  const work = earlierOnly
    ? `These pages can still contain an earlier version of it: ${listed(earlier)}. Check and correct only these with the operation \`incorporate-decision\`, and list those whose text is already right in \`unchanged\`. Do not change the other pages that the operation lists in \`notListed\`.`
    : `Update the pages that it affects with the operation \`incorporate-decision\`, which also links them to the decision.${earlier.length > 0 ? ` These pages can still contain an earlier version of it: ${listed(earlier)}.` : ""}`;
  return {
    action: "apply-decision",
    phase: "discuss",
    target: { kind: "decision", id, label: title },
    message: `${accepted} ${work} ${PROBLEMS}`,
    source: earlierOnly ? correctionSource(decision) : decisionSource(decision),
    ...(agent ? { chosenAgent: agent } : {}),
    metadata: {
      decisionId: id,
      ...(earlierOnly ? { earlierPages: earlier } : {}),
    },
  };
}

/** Stops the work on a decision when it changes. A record save never sends new work. */
const stopsWhenChanged = (kind: string): TaskSourceHandler => ({
  kind,
  withdrawnReason: "The decision changed or is no longer accepted.",
  wantsResult: (sourceId: string, records: CollectionRecordsMap) => {
    const decision = records.decisions?.find(
      (r) => r.id === decisionIdOf(sourceId),
    );
    return (
      decision?.data.status === "accepted" &&
      sourceIdOf(decision.id, decision.data) === sourceId
    );
  },
  saveResult: async () => {},
});

export const decisionTasks = stopsWhenChanged(DECISION_SOURCE);
export const decisionCorrections = stopsWhenChanged(CORRECTION_SOURCE);
