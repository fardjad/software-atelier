import type {
  DeleteEffect,
  DeletePagesContext,
  DeletePagesResult,
  RecordRef,
} from "../../../../../model/index.ts";
import {
  archivedPlanWork,
  artifactsOf,
  chainIdOf,
  sourcesIn,
  stepFinder,
  stillPointedTo,
} from "../../../model/chains/index.ts";
import {
  type Approval,
  type Decision,
  isOver,
  isRemoved,
  type Question,
  type Removal,
  withoutProblems,
  withoutReplacements,
} from "../../../model/decisions/index.ts";
import { grillingIdOf } from "../../../model/grilling/index.ts";
import { MEASURES, measuresOf } from "../../../model/impact/index.ts";
import {
  carriesOut,
  type ExecutablePlan,
  openStepsLeaving,
  type PlanStep,
  withoutPages,
} from "../../../model/plans/index.ts";
import { archiveApproval } from "../archive-approval.ts";
import { checkNobodyWorks, checkOrder } from "../work-in-progress.ts";
import { type Belonging, decisionsOf, questionsOf } from "./belongings.ts";

/** Says what is deleted with pages, and what stays because something else needs it. */

type Saved = NonNullable<DeletePagesResult["saveRecords"]>[number];

const isDecision = ({ record }: Belonging) => record.collection === "decisions";

const decisionOf = ({ record }: Belonging) =>
  record.data as unknown as Decision;

/** A decision without a status was accepted. */
const isAccepted = (belonging: Belonging): boolean =>
  isDecision(belonging) &&
  (decisionOf(belonging).status ?? "accepted") === "accepted";

/** Whether somebody decided or answered this. */
const isSaid = (belonging: Belonging): boolean =>
  isDecision(belonging)
    ? decisionOf(belonging).status !== "proposed"
    : (belonging.record.data as unknown as Question).answer !== undefined;

export function deleteWithPages(ctx: DeletePagesContext): DeletePagesResult {
  const { pages, records } = ctx;
  const gone = new Set(pages.map((p) => p.slug));
  const plan = planWithout(ctx, gone);
  const measures = measuresOf(records).filter((m) => gone.has(m.page));

  const belongings = [...decisionsOf(ctx), ...questionsOf(ctx)];
  const going = belongings.filter((b) => b.keptBy === undefined);
  const ids = (collection: string, all: readonly string[]) =>
    all
      .filter((id) => records[collection]?.some((r) => r.id === id))
      .map((id): RecordRef => ({ collection, id }));
  const grillings = ids("grillings", [...gone].map(grillingIdOf));
  const others = [
    ...grillings,
    ...ids("chains", [...gone].map(chainIdOf)),
    ...ids(
      MEASURES,
      measures.map((m) => m.id),
    ),
  ];
  const pointedTo = stillPointedTo(
    going.map((b) => b.record),
    sourcesIn(
      {
        ...without(records, others),
        ...(plan.saved
          ? { plan: records.plan?.map((r) => ({ ...r, ...plan.saved })) ?? [] }
          : {}),
      },
      ctx.comments,
    ),
  );
  checkNobodyWorks(ctx, {
    ...{ pages, measures, steps: plan.workedOn },
    decisions: going.filter(isDecision).map(decisionOf),
  });

  const decisions = decisionsWithout(ctx, going.filter(isDecision));
  const needsBasis = going.some(isAccepted) || decisions.restored.length > 0;
  const approval =
    needsBasis && !ctx.isPreview
      ? archiveApproval(
          ctx,
          "delete an accepted decision with its page, or make one apply again that it had replaced",
          { used: going.filter(isDecision).map((b) => decisionOf(b).approval) },
        )
      : undefined;
  const isDeleted = ({ record }: Belonging) => !pointedTo.has(record);
  const removed = going
    .filter((b) => !isDeleted(b) && !isRemoved(b.record.data))
    .map((b) => markRemoved(b, ctx, isAccepted(b) ? approval : undefined));
  return {
    effects: [
      ...belongings.map((b) => effectOf(b, pointedTo.get(b.record))),
      ...decisions.restored.map(
        ({ title }): DeleteEffect => ({
          ...{ kind: "Decision", title, outcome: "restored" },
          because: "What had replaced it is gone",
        }),
      ),
      ...plan.effects,
      ...measures.map(({ name }) => deleted("Measure", name)),
      ...pages
        .filter((p) => grillings.some((g) => g.id === grillingIdOf(p.slug)))
        .map((p) => deleted("Grilling", p.title)),
    ],
    deleteRecords: [
      ...others,
      ...going
        .filter(isDeleted)
        .map(({ record: { collection, id } }) => ({ collection, id })),
    ],
    saveRecords: [
      ...decisions.saved,
      ...removed.map((r) =>
        r.collection === "decisions"
          ? { ...r, data: { ...decisions.change(r.id, r.data) } }
          : r,
      ),
      ...(plan.saved ? [plan.saved] : []),
    ],
    iterations: iterationsWithout(ctx, gone),
    takesDecisionBack: going.some(isSaid) || decisions.restored.length > 0,
    needsBasis,
  };
}

const deleted = (kind: string, title: string): DeleteEffect => ({
  ...{ kind, title },
  outcome: "deleted",
});

function effectOf(
  belonging: Belonging,
  pointer: string | undefined,
): DeleteEffect {
  const { record, keptBy } = belonging;
  const kind = isDecision(belonging) ? "Decision" : "Question";
  const { title = record.id } = record.data as { readonly title?: string };
  if (keptBy) return { kind, title, outcome: "kept", because: keptBy };
  return pointer
    ? { kind, title, outcome: "removed", because: `${pointer} points to it` }
    : deleted(kind, title);
}

const without = (
  records: DeletePagesContext["records"],
  gone: readonly RecordRef[],
): DeletePagesContext["records"] =>
  Object.fromEntries(
    Object.entries(records).map(([collection, list]) => [
      collection,
      list.filter(
        (r) => !gone.some((g) => g.collection === collection && g.id === r.id),
      ),
    ]),
  );

function markRemoved(
  { record: { collection, id, data }, page }: Belonging,
  { actor }: DeletePagesContext,
  approval: Approval | undefined,
): Saved {
  const removal: Removal = {
    at: new Date().toISOString(),
    ...(actor ? { by: actor } : {}),
    page,
    ...(approval ? { approval } : {}),
  };
  return { collection, id, data: { ...data, status: "removed", removal } };
}

/** The decisions that stay, without what is gone. Another page can get the slug of a deleted one. */
function decisionsWithout(
  { records, iterations, pages }: DeletePagesContext,
  going: readonly Belonging[],
): {
  readonly saved: readonly Saved[];
  readonly restored: readonly Decision[];
  /** The same for one that is marked as removed. */
  readonly change: (id: string, data: Saved["data"]) => Decision;
} {
  const gone = new Map(going.map((b) => [b.record.id, decisionOf(b)]));
  const slugs = new Set(pages.map((p) => p.slug));
  /** An archived chain needs the decision to name its problem when it comes back. */
  const isArchived = (problem: string, id: string) =>
    iterations.some((it) =>
      artifactsOf(it).chains?.some(
        (c) => c.problem === problem && c.decisions.some((d) => d.id === id),
      ),
    );
  const change = (id: string, data: Saved["data"]) =>
    withoutProblems(
      withoutReplacements(data as unknown as Decision, gone),
      (problem) => slugs.has(problem) && !isArchived(problem, id),
    );
  const changed = (records.decisions ?? [])
    .filter(({ id }) => !gone.has(id))
    .map(({ id, data }) => ({
      id,
      before: data as unknown as Decision,
      after: change(id, data),
    }))
    .filter(({ before, after }) => before !== after);
  return {
    change,
    saved: changed.map(({ id, after }) => ({
      ...{ collection: "decisions", id },
      data: { ...after },
    })),
    restored: changed
      .filter(({ before, after }) => isOver(before) && !isOver(after))
      .map(({ after }) => after),
  };
}

interface PlanChange {
  readonly saved?: Saved;
  readonly effects: readonly DeleteEffect[];
  /** The steps for the deleted pages. */
  readonly workedOn: readonly PlanStep[];
}

/** Open steps go with the last page that they carry out. Finished ones stay. */
function planWithout(
  ctx: DeletePagesContext,
  gone: ReadonlySet<string>,
): PlanChange {
  const { records, iterations, remainingPages } = ctx;
  const record = records.plan?.[0];
  const plan = record?.data as unknown as ExecutablePlan | undefined;
  if (!record || !plan) return { effects: [], workedOn: [] };
  const archive = archivedPlanWork(iterations);
  const leaving = openStepsLeaving(
    plan,
    {
      leaving: [...gone],
      remaining: remainingPages.map((p) => p.slug),
      planLeaves: false,
    },
    archive,
  );
  checkOrder(
    plan.steps,
    leaving,
    "would be deleted with its page. Change the plan first.",
  );
  const update = (step: PlanStep) =>
    withoutPages(
      step,
      (page) => gone.has(page) && carriesOut(step, page, archive),
    );
  const steps = plan.steps.filter((s) => !leaving.includes(s)).map(update);
  const archivedSteps = plan.archivedSteps?.map(update);
  const isChanged = [
    ...plan.steps.map((s) => !steps.includes(s)),
    ...(plan.archivedSteps ?? []).map((s) => !archivedSteps?.includes(s)),
  ].includes(true);
  const finished = plan.steps.filter(
    (s) => s.status === "done" && !steps.includes(s),
  );
  return {
    workedOn: [...stepFinder(ctx)(...gone), ...leaving],
    effects: [
      ...leaving.map((s) => deleted("Step", s.title)),
      ...finished.map(
        ({ title }): DeleteEffect => ({
          ...{ kind: "Step", title, outcome: "kept", because: "It is done" },
        }),
      ),
    ],
    ...(isChanged
      ? {
          saved: {
            ...{ collection: "plan", id: record.id },
            data: {
              ...{ ...plan, steps },
              ...(archivedSteps ? { archivedSteps } : {}),
              updatedAt: new Date().toISOString(),
            },
          },
        }
      : {}),
  };
}

/** A new page with the slug of a deleted one must not get its earlier plan. */
function iterationsWithout(
  { iterations }: DeletePagesContext,
  gone: ReadonlySet<string>,
): NonNullable<DeletePagesResult["iterations"]> {
  return Object.fromEntries(
    iterations.flatMap((it) => {
      const { cameBack = [] } = artifactsOf(it);
      const left = cameBack.filter((c) => !gone.has(c.page));
      if (left.length === cameBack.length) return [];
      const { cameBack: _, ...artifacts } = it.artifacts ?? {};
      const isNeeded =
        left.length > 0 ||
        iterations.some((other) =>
          artifactsOf(other).earlier?.some((e) => e.iteration === it.id),
        );
      return [
        [
          it.id,
          {
            isNeeded,
            artifacts: {
              ...artifacts,
              ...(left.length > 0 ? { cameBack: left } : {}),
            },
          },
        ],
      ];
    }),
  );
}
