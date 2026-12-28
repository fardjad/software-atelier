/** Finished steps that show that the work for a page is done. They stay until an iteration has them. */
import type {
  CollectionRecord,
  Iteration,
  Page,
  RecordDeleteContext,
  RecordSaveContext,
} from "../../model/index.ts";
import { artifactsOf, carriesOut, stepsOf } from "./chains.ts";
import type { ExecutablePlan, PlanStep } from "./schemas.ts";

type Steps = Partial<Pick<ExecutablePlan, "steps" | "archivedSteps">>;

/** An archived step is done, whatever its status says. */
const finishedStepsOf = ({
  steps = [],
  archivedSteps = [],
}: Steps): readonly PlanStep[] => [
  ...archivedSteps,
  ...steps.filter((s) => s.status === "done"),
];

/**
 * The ids of the finished steps that carry out a page that is still in its phase, and of the
 * reviews that belong to them. So are the steps that connect such a review with what it checks.
 */
export function neededSteps(
  plan: Steps,
  pages: readonly Pick<Page, "slug">[],
  iterations: readonly Iteration[],
): ReadonlySet<string> {
  const current = [...(plan.archivedSteps ?? []), ...(plan.steps ?? [])].filter(
    (s) => !s.inIteration,
  );
  const counting = new Set(
    stepsOf(current, (step) =>
      pages.some((p) => carriesOut(step, p.slug, iterations)),
    ).map((s) => s.id),
  );
  const byId = new Map(current.map((s) => [s.id, s]));
  const leadsToWork = new Map<string, boolean>();
  /** Whether a step that comes before this one carries out a page. */
  const leads = (id: string): boolean => {
    const known = leadsToWork.get(id);
    if (known !== undefined) return known;
    // Two steps that wait for each other lead nowhere.
    leadsToWork.set(id, false);
    const found = (byId.get(id)?.dependsOn ?? [])
      .map((before) => counting.has(before) || leads(before))
      .includes(true);
    leadsToWork.set(id, found);
    return found;
  };
  const needed = new Set(counting);
  for (const id of needed) {
    for (const before of byId.get(id)?.dependsOn ?? []) {
      if (byId.has(before) && leads(before)) needed.add(before);
    }
  }
  return new Set(
    finishedStepsOf(plan)
      .map((s) => s.id)
      .filter((id) => needed.has(id)),
  );
}

/** Deletes the archived steps that nothing needs, and what depends on them no longer does. */
export function withoutArchivedSteps(
  plan: ExecutablePlan,
  pages: readonly Pick<Page, "slug">[],
  iterations: readonly Iteration[],
): ExecutablePlan {
  const needed = neededSteps(plan, pages, iterations);
  const archived = plan.archivedSteps ?? [];
  const active = new Set(plan.steps.map((s) => s.id));
  const deleted = new Set(
    archived.map((s) => s.id).filter((id) => !needed.has(id)),
  );
  // These are done, so nothing has to wait for them.
  const update = (step: PlanStep): PlanStep =>
    step.dependsOn
      ? {
          ...step,
          dependsOn: step.dependsOn.filter(
            (id) => active.has(id) || !deleted.has(id),
          ),
        }
      : step;
  return {
    ...plan,
    steps: plan.steps.map(update),
    archivedSteps: archived.filter((s) => needed.has(s.id)).map(update),
  };
}

/** What a finished step was about. If it differs, the step is other work. */
const workOf = ({
  title,
  description = "",
  role = "",
  acceptance = [],
}: PlanStep): string => JSON.stringify([title, description, role, acceptance]);

/** A step with the id of an archived one would not count for its page. */
function checkNewStepIds(
  plan: ExecutablePlan,
  previous: CollectionRecord | null,
  iterations: readonly Iteration[],
): void {
  const { steps = [], archivedSteps = [] } = (previous?.data ?? {}) as Steps;
  const known = new Set([...steps, ...archivedSteps].map((s) => s.id));
  const listed = new Set(
    iterations
      .map(artifactsOf)
      .flatMap(({ chains = [], pageSteps = {} }) => [
        ...chains.flatMap((c) => c.steps.map((s) => s.id)),
        ...Object.values(pageSteps).flat(),
      ]),
  );
  const taken = [...plan.steps, ...(plan.archivedSteps ?? [])].find(
    (s) => !known.has(s.id) && listed.has(s.id),
  );
  if (taken) {
    throw new Error(
      `An iteration already has a step with the id "${taken.id}". Give the new step another id.`,
    );
  }
}

const KEPT_FIELDS = ["status", "inIteration", "planInIteration"] as const;

/**
 * Keeps the finished steps that a new plan leaves out, if a page or a step still needs them. An
 * agent that writes a new plan does not have to know about them.
 */
export function checkPlan({
  previous,
  input,
  data,
  pages,
  iterations,
}: RecordSaveContext): Readonly<Record<string, unknown>> {
  checkNewStepIds(data as unknown as ExecutablePlan, previous, iterations);
  if (!previous) return data;
  const stored = previous.data as unknown as ExecutablePlan;
  const finished = new Map(finishedStepsOf(stored).map((s) => [s.id, s]));

  const checkStep = (step: PlanStep, sent: unknown, isArchived: boolean) => {
    const old = finished.get(step.id);
    if (!old) return step;
    const missing = old.carriesOut?.find(
      (page) =>
        !step.carriesOut?.includes(page) &&
        pages.some((p) => p.slug === page) &&
        carriesOut(old, page, iterations),
    );
    if (workOf(old) !== workOf(step) || missing !== undefined) {
      throw new Error(
        `The step "${step.id}" is already done, and ${
          missing === undefined
            ? "this one is other work"
            : `this one does not carry out the page "${missing}"`
        }. Give the new step a new id.`,
      );
    }
    const isSent = (field: string) =>
      (sent as Record<string, unknown> | undefined)?.[field] !== undefined;
    const kept = Object.fromEntries(
      KEPT_FIELDS.filter((field) => !isSent(field)).flatMap((field) => {
        const value =
          old[field] ??
          // The schema makes a step without a status pending.
          (field === "status" && !isArchived ? "done" : undefined);
        return value === undefined ? [] : [[field, value]];
      }),
    );
    return { ...step, ...kept };
  };

  const plan = data as unknown as ExecutablePlan;
  const sent = input as Partial<Record<"steps" | "archivedSteps", unknown[]>>;
  const steps = plan.steps.map((s, i) => checkStep(s, sent.steps?.[i], false));
  const archived = plan.archivedSteps?.map((s, i) =>
    checkStep(s, sent.archivedSteps?.[i], true),
  );
  const saved = new Set([...steps, ...(archived ?? [])].map((s) => s.id));
  const needed = neededSteps(stored, pages, iterations);
  const comesFirst = new Set(steps.flatMap((s) => s.dependsOn ?? []));
  const kept = [...finished.values()].filter(
    ({ id }) => !saved.has(id) && (needed.has(id) || comesFirst.has(id)),
  );
  return {
    ...data,
    steps,
    ...(archived || kept.length > 0
      ? { archivedSteps: [...(archived ?? []), ...kept] }
      : {}),
  };
}

export function checkPlanDelete({
  record,
  pages,
  iterations,
}: RecordDeleteContext): void {
  const plan = record.data as unknown as ExecutablePlan;
  const count = neededSteps(plan, pages, iterations).size;
  if (count === 0) return;
  throw new Error(
    `The plan has ${count === 1 ? "a finished step" : `${count} finished steps`} that show${count === 1 ? "s" : ""} that the work for a page is done, so it cannot be deleted. Save a new plan instead. Atelier keeps these steps in it as archived.`,
  );
}
