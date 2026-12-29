import {
  awaitedRecords,
  isTaskFinal,
  type NewTask,
  type Page,
  pageArtifactId,
  recordArtifactId,
  type Signal,
  type TaskOriginHandler,
  type TaskResult,
  waitingFor,
} from "../../model/index.ts";
import { discussionsOf, modelsOf } from "./chains.ts";
import { checksField } from "./checks.ts";
import { isReview } from "./plan-review.ts";
import type {
  CheckResult,
  Decision,
  ExecutablePlan,
  PlanStep,
} from "./schemas.ts";

export const PLAN_STEP_ORIGIN = "plan-step";
export const PLAN_REPORT_ORIGIN = "plan-report";

/** The tasks of the steps of a plan that are not over, by the id of the step. */
export const openStepTasks = (
  signals: readonly Signal[],
  initiativeId: string,
): ReadonlyMap<string, Signal["tasks"][number]> =>
  new Map(
    signals
      .filter((s) => s.initiativeId === initiativeId)
      .flatMap((s) => s.tasks)
      .flatMap((t) =>
        t.origin?.kind === PLAN_STEP_ORIGIN && !isTaskFinal(t)
          ? [[t.origin.id, t] as const]
          : [],
      ),
  );

/** The steps that Execute sends: the open ones that have no task yet. */
export const actionableStepsOf = (
  plan: ExecutablePlan,
  tasks: ReadonlyMap<string, unknown>,
): readonly PlanStep[] =>
  plan.steps.filter((s) => {
    const status = s.status ?? "pending";
    return (
      (status === "pending" || status === "in-progress") && !tasks.has(s.id)
    );
  });

/** Saves what came of the work on a plan step in the plan. */
export const planStepTasks: TaskOriginHandler = {
  kind: PLAN_STEP_ORIGIN,
  // Finishing a whole signal does not say that each of its steps is done.
  finishesWithSignal: false,
  collection: "plan",
  resultFields: [checksField],

  needs: (stepId, records) => {
    const plan = planOf(records.plan);
    const step = plan?.steps.find((s) => s.id === stepId);
    return {
      ...(step?.role ? { role: step.role } : {}),
      dependencies: dependenciesOf(plan, stepId),
    };
  },

  background: (stepId, { records, pages }) => {
    const step = planOf(records.plan)?.steps.find((s) => s.id === stepId);
    const named = pages.filter((p) => step?.carriesOut?.includes(p.slug));
    if (named.length === 0) return null;
    const problems = pages.filter(
      (p) =>
        p.pageType === "problem-brief" &&
        (named.includes(p) ||
          [...discussionsOf(p.slug, pages), ...modelsOf(p.slug, pages)].some(
            (page) => named.includes(page),
          )),
    );
    const slugs = new Set(problems.map((p) => p.slug));
    const discussions = problems.flatMap((p) => discussionsOf(p.slug, pages));
    const decisions = (records.decisions ?? [])
      .map((r) => r.data as unknown as Decision)
      .filter(
        (d) => d.status === "accepted" && d.problems?.some((p) => slugs.has(p)),
      );
    const others = [...new Set([...named, ...discussions])].filter(
      (p) => !problems.includes(p),
    );
    const pageLine = ({ slug, title }: Page) =>
      `- "${title}" (${pageArtifactId(slug)})`;
    const parts = [
      ["The problem behind this step:", problems.map(pageLine)],
      [
        "The decisions about it:",
        decisions.map(
          ({ id, title }) =>
            `- "${title}" (${recordArtifactId("decisions", id)})`,
        ),
      ],
      ["Other pages about it:", others.map(pageLine)],
    ] as const;
    return parts
      .filter(([, lines]) => lines.length > 0)
      .map(([label, lines]) => [label, ...lines].join("\n"))
      .join("\n");
  },

  overview: (records) => {
    const plan = planOf(records.plan);
    return [...(plan?.archivedSteps ?? []), ...(plan?.steps ?? [])].map(
      ({ id, title, status = "pending", dependsOn = [], note, result }) => ({
        id,
        title,
        status: status === "pending" ? "todo" : status,
        dependsOn,
        ...(result || status === "done"
          ? { result: originResult(note, result) }
          : {}),
      }),
    );
  },

  wantsResult: (stepId, records) => {
    const step = planOf(records.plan)?.steps.find((s) => s.id === stepId);
    return Boolean(step && step.status !== "done" && step.status !== "on-hold");
  },

  saveResult: async (stepId, result, { records, upsertRecord }) => {
    const plan = planOf(records.plan);
    if (!plan || result.kind === "closed") return;
    await upsertRecord("plan", "default", {
      ...plan,
      steps: plan.steps.map((s) =>
        s.id === stepId ? applyResult(s, result) : s,
      ),
      updatedAt: result.at,
    });
  },

  afterFailure: async (stepId, { records, upsertRecord, agentOf, isBusy }) => {
    const before = planOf(records.plan);
    const step = before?.steps.find((s) => s.id === stepId);
    if (!before || !step || !isReview(step)) return [];
    const { max, sent } = step.rounds ?? { max: 0, sent: [] };
    if (sent.length >= max) return [];
    const opened = openAgain(before, stepId);
    if (!opened) return [];
    const { plan, about } = opened;
    const again = [...about, stepId];
    // Somebody has to decide if a step cannot start, or if the user put it on hold.
    const canStart = about.every(
      (id) =>
        !isBusy(id) &&
        before.steps.find((s) => s.id === id)?.status !== "on-hold" &&
        dependenciesOf(plan, id).every(
          (d) => d.done || again.includes(d.id) || isBusy(d.id),
        ),
    );
    if (!canStart) return [];
    await upsertRecord("plan", "default", {
      ...plan,
      updatedAt: new Date().toISOString(),
    });
    return plan.steps
      .filter((s) => again.includes(s.id))
      .map((s) => stepTask(plan, s, agentOf(s.id)));
  },

  afterSeries: (_execution, records) => {
    const plan = planOf(records.plan);
    return plan ? reportTask(plan) : null;
  },
};

/** The task at the end of a plan that several agents shared. */
export const planReportTasks: TaskOriginHandler = {
  kind: PLAN_REPORT_ORIGIN,
  collection: "report",
  needs: () => ({ role: "editor", dependencies: [] }),
  wantsResult: (_execution, records) => planOf(records.plan) !== undefined,
  // The agent saves the report itself.
  saveResult: async () => {},
};

/** The task for a step, with the findings that it has to fix. */
export function stepTask(
  plan: ExecutablePlan,
  s: PlanStep,
  agent?: string,
): NewTask {
  const reviewed = plan.steps.find((r) => r.id === s.findings?.from);
  return {
    action: "execute-plan",
    phase: "plan",
    target: { kind: "plan-step", id: s.id, label: s.title },
    origin: { kind: PLAN_STEP_ORIGIN, id: s.id },
    ...(s.contextGroup ? { contextGroup: s.contextGroup } : {}),
    ...(s.dependsOn?.length ? { dependsOn: s.dependsOn } : {}),
    ...(agent ? { chosenAgent: agent } : {}),
    message: [
      `Execute this step of the plan "${plan.title}": ${s.title}`,
      ...(s.description ? [s.description] : []),
      ...(s.findings
        ? [
            s.findings.from === s.id
              ? `You did this before, and it failed with these findings. See whether they are fixed, and check the rest again:\n${s.findings.text}`
              : `This step was done before. "${reviewed?.title ?? s.findings.from}" found something that has to be fixed, so keep the rest and fix this:\n${s.findings.text}`,
          ]
        : []),
    ].join("\n"),
  };
}

function reportTask(plan: ExecutablePlan): NewTask {
  const checks = plan.checks.map(({ id, description, label, command }) =>
    [
      `- ${id}`,
      ...(description || label ? [`: ${description ?? label}`] : []),
      ...(command ? [` (\`${command}\`)`] : []),
    ].join(""),
  );
  return {
    action: "report-plan",
    phase: "plan",
    target: { kind: "plan", id: "default", label: `Report: ${plan.title}` },
    origin: { kind: PLAN_REPORT_ORIGIN, id: "" },
    message: [
      `Agents did the steps of the plan "${plan.title}", and none of them is unfinished any more. Check the whole plan and submit its build report. Do not do any step yourself.`,
      `1. See what came of the steps with the overview and their results.
2. ${checks.length > 0 ? "Have the checks below run, one after the other. Take the project files before, and give them back afterwards." : "The plan has no checks of its own."}
3. Save the report as \`record:report:default\`, and replace an earlier one completely. Say in \`summary\` what came of the plan, and list what was built in \`builtItems\`, and what was done in another way than planned in \`deviations\`. List each check in \`checkResults\` with \`checkId\`, \`passed\`, and \`details\`. For one that did not run, set \`passed\` to false and \`notRun\` to true, and say why. List the steps that are not done in \`remainingWork\`, and what they wait for or failed with in \`blockers\`. The \`status\` is \`passed\` only if every step is done and every check passed. Otherwise, it is \`partial\`, or \`blocked\` if nothing can go on.
4. Do not commit, unless the instructions of the project or the plan say that agents commit. Finishing a plan is no reason to do it. If they do say so, include the report and the results of the steps in the plan.`,
      ...(checks.length > 0
        ? [`Checks of the plan:\n${checks.join("\n")}`]
        : []),
      ...(plan.reportInstruction
        ? [
            `The plan says this about its execution and its report. The steps are over, so only the part about the report is left for you:\n${plan.reportInstruction}`,
          ]
        : []),
    ].join("\n\n"),
  };
}

/** Steps that were left open because this one was not done, directly or through others. */
export function leftBehind(
  plan: ExecutablePlan,
  id: string,
  isBusy: (id: string) => boolean,
): readonly string[] {
  const found = new Set([id]);
  for (let size = 0; size < found.size; ) {
    size = found.size;
    for (const s of plan.steps) {
      if (
        (s.status ?? "pending") === "pending" &&
        !isBusy(s.id) &&
        s.dependsOn?.some((dep) => found.has(dep))
      ) {
        found.add(s.id);
      }
    }
  }
  found.delete(id);
  return [...found];
}

/** Forgets results of checks that no longer say anything, because they run again. */
function withoutChecks(step: PlanStep): PlanStep {
  if (!step.result) return step;
  const { checks: _checks, about: _about, ...result } = step.result;
  return { ...step, result };
}

/**
 * Opens the steps that the findings of a step are about, so that they come before it once more.
 * Null if the step has no findings about others.
 */
export function openAgain(
  plan: ExecutablePlan,
  id: string,
): { readonly plan: ExecutablePlan; readonly about: readonly string[] } | null {
  const from = plan.steps.find((s) => s.id === id);
  const about = from?.result?.about ?? [];
  if (from?.status !== "blocked" || about.length === 0) return null;
  const findings = { from: id, text: from.note ?? "" };
  const reopen = ({
    completedAt: _completedAt,
    note: _note,
    waitsFor: _waitsFor,
    alsoWaitsFor: _alsoWaitsFor,
    ...rest
  }: PlanStep): PlanStep => ({
    ...withoutChecks(rest),
    status: "pending",
    findings,
  });
  const archived = plan.archivedSteps ?? [];
  const steps = [
    ...archived.filter((s) => about.includes(s.id)),
    ...plan.steps,
  ].map((s): PlanStep => {
    if (about.includes(s.id)) return reopen(s);
    if (s.id !== id) return s;
    // Without this, it would start again at once if a step in between is still done.
    const dependsOn = [...new Set([...(s.dependsOn ?? []), ...about])];
    const round = { at: new Date().toISOString(), text: findings.text, about };
    const { max = 0, sent = [] } = s.rounds ?? {};
    // The findings of this round are in the list now.
    const { note: _note, ...rest } = withoutChecks(s);
    return {
      ...rest,
      status: "pending",
      dependsOn,
      findings,
      rounds: { max, sent: [...sent, round] },
    };
  });
  const known = about.filter((step) => steps.some((s) => s.id === step));
  if (known.length === 0) return null;
  return {
    about: known,
    plan: {
      ...plan,
      steps,
      archivedSteps: archived.filter((s) => !about.includes(s.id)),
    },
  };
}

/** The steps that come first. One that was archived is done, and one that was removed is not. */
export function dependenciesOf(plan: ExecutablePlan | undefined, id: string) {
  const step = plan?.steps.find((s) => s.id === id);
  return (step?.dependsOn ?? []).map((dep) => {
    const active = plan?.steps.find((s) => s.id === dep);
    const archived = plan?.archivedSteps?.find((s) => s.id === dep);
    return {
      id: dep,
      title: (active ?? archived)?.title ?? dep,
      done: active ? active.status === "done" : archived !== undefined,
    };
  });
}

function planOf(
  records: Parameters<TaskOriginHandler["wantsResult"]>[1][string] | undefined,
): ExecutablePlan | undefined {
  return records?.[0]?.data as unknown as ExecutablePlan | undefined;
}

/** What agents read about a step. Its checks are a result field. */
function originResult(
  note: string | undefined,
  { checks, ...result }: NonNullable<PlanStep["result"]> = {},
) {
  return {
    ...(note ? { summary: note } : {}),
    ...result,
    ...(checks ? { resultFields: { checks } } : {}),
  };
}

function applyResult(step: PlanStep, result: TaskResult): PlanStep {
  const {
    waitsFor: _waitsFor,
    alsoWaitsFor: _alsoWaitsFor,
    note,
    result: _result,
    ...rest
  } = step;
  const { next, changes, resultFields, about, taskId } = result;
  const checks = resultFields?.checks as readonly CheckResult[] | undefined;
  const own = {
    ...(next ? { next } : {}),
    ...(changes ? { changes } : {}),
    ...(checks ? { checks } : {}),
    ...(about ? { about } : {}),
    ...(taskId ? { taskId } : {}),
  };
  const reason = result.summary ? { note: result.summary } : {};
  switch (result.kind) {
    case "done": {
      const { findings: _findings, ...finished } = rest;
      return {
        ...finished,
        ...reason,
        result: own,
        status: "done",
        completedAt: result.at,
      };
    }
    case "failed":
      return { ...rest, ...reason, result: own, status: "blocked" };
    case "waiting":
      return {
        ...rest,
        ...reason,
        status: "waiting",
        ...waitingFor(awaitedRecords(result)),
      };
    case "skipped":
      return { ...rest, ...reason, status: "pending" };
    default:
      return { ...rest, ...(note ? { note } : {}), status: "pending" };
  }
}
