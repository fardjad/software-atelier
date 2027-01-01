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
  type TaskOrigin,
  type TaskOriginHandler,
} from "../../../../model/index.ts";
import type { Decision } from "./schemas.ts";

const DECISION_ORIGIN = "decision";
/** An origin of its own, so that applying the decision later is separate work. */
const CORRECTION_ORIGIN = "decision-correction";

/** A new verdict needs a new approval, so its time says which version of the decision it is. */
const originIdOf = (id: string, { approval }: Partial<Decision>): string =>
  `${id}@${approval?.at ?? ""}`;

const decisionIdOf = (originId: string): string =>
  originId.slice(0, originId.lastIndexOf("@"));

/** The decision that a task applies or corrects. */
export const decisionOfTask = ({
  origin,
}: Pick<Task, "origin">): string | undefined =>
  origin && [DECISION_ORIGIN, CORRECTION_ORIGIN].includes(origin.kind)
    ? decisionIdOf(origin.id)
    : undefined;

/** The origin of the task that applies this version of a decision. */
export const decisionOrigin = ({
  id,
  data,
}: Pick<CollectionRecord, "id" | "data">): TaskOrigin => ({
  kind: DECISION_ORIGIN,
  id: originIdOf(id, data),
});

/** The origin of the task that corrects pages with an earlier version of this one. */
export const correctionOrigin = ({
  id,
  data,
}: Pick<CollectionRecord, "id" | "data">): TaskOrigin => ({
  kind: CORRECTION_ORIGIN,
  id: originIdOf(id, data),
});

/** True if a task of this origin is not finished yet. */
export const hasOpenTask = (
  tasks: readonly Task[],
  { kind, id }: TaskOrigin,
): boolean =>
  tasks.some(
    (t) => t.origin?.kind === kind && t.origin.id === id && !isTaskFinal(t),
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
    ({ origin }) =>
      (origin?.kind === DECISION_ORIGIN ||
        origin?.kind === CORRECTION_ORIGIN) &&
      decisionIdOf(origin.id) === decision,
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
            (done.origin?.id === stopped.origin?.id &&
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
    target: {
      kind: "decision",
      id,
      label: title,
      artifactId: recordArtifactId("decisions", id),
    },
    message: `${accepted} ${work} ${PROBLEMS}`,
    origin: earlierOnly ? correctionOrigin(decision) : decisionOrigin(decision),
    ...(agent ? { chosenAgent: agent } : {}),
    metadata: {
      decisionId: id,
      ...(earlierOnly ? { earlierPages: earlier } : {}),
    },
  };
}

/** Stops the work on a decision when it changes. A record save never sends new work. */
const stopsWhenChanged = (kind: string): TaskOriginHandler => ({
  kind,
  withdrawnReason: "The decision changed or is no longer accepted.",
  wantsResult: (originId: string, records: CollectionRecordsMap) => {
    const decision = records.decisions?.find(
      (r) => r.id === decisionIdOf(originId),
    );
    return (
      decision?.data.status === "accepted" &&
      originIdOf(decision.id, decision.data) === originId
    );
  },
  saveResult: async () => {},
});

export const decisionTasks = stopsWhenChanged(DECISION_ORIGIN);
export const decisionCorrections = stopsWhenChanged(CORRECTION_ORIGIN);
