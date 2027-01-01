import {
  Archive,
  Check,
  ChevronDown,
  ChevronRight,
  Circle,
  Clock,
  PauseCircle,
  Play,
  PlayCircle,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
  XCircle,
} from "lucide-react";
import { useState } from "react";
import {
  AgentChoice,
  AwaitedRecordLink,
  type BlockRenderProps,
  cancelSignal,
  contributorUrl,
  handledBy,
  MarkdownViewer,
  mayDo,
  SavedBy,
  TaskWaitNotice,
} from "../../../../../client.ts";
import { awaitedRecords } from "../../../../../model/index.ts";
import {
  archivedPlanWork,
  iterationOfPlanPage,
  stepAnchor,
} from "../../../model/chains/index.ts";
import {
  GRILLING_MARK,
  grillingOf,
  markedByGrilling,
} from "../../../model/grilling/index.ts";
import {
  actionableStepsOf,
  type BuildReport,
  type ExecutablePlan,
  isReview,
  lacksReview,
  leftBehind,
  neededSteps,
  openStepTasks,
  PLAN_STEP_ORIGIN,
  type PlanStep,
  type PlanStepStatus,
} from "../../../model/plans/index.ts";
import { CarriesOut } from "../chains/chain-strip.tsx";
import { planGrillingNotice } from "../grilling/grilling-status.tsx";
import { PLAYBOOK } from "../shared/contributor.ts";
import { RecordText } from "../shared/RecordText.tsx";
import { FinishedPlan } from "./archived-plan.tsx";
import {
  BuildReportBlock,
  RoundsOfReview,
  StepRequirements,
  StepResult,
} from "./plan-results.tsx";

/** What was done to a step with this status, before the name of who did it. */
const STEP_DID: Partial<Record<PlanStepStatus, string>> = {
  done: "Finished",
  blocked: "Blocked",
  "on-hold": "Put on hold",
};

const PLAN_STEP_BADGE: Record<
  PlanStepStatus,
  {
    readonly label: string;
    readonly bg: string;
    readonly fg: string;
    readonly border: string;
  }
> = {
  done: {
    label: "Done",
    bg: "var(--positive-subtle)",
    fg: "var(--positive-text)",
    border: "var(--positive-text)",
  },
  "in-progress": {
    label: "In progress",
    bg: "var(--accent-subtle)",
    fg: "var(--accent-text)",
    border: "var(--accent-bg)",
  },
  "on-hold": {
    label: "On hold",
    bg: "var(--warn-subtle)",
    fg: "var(--warn-text)",
    border: "var(--warn-border)",
  },
  blocked: {
    label: "Blocked",
    bg: "var(--danger-subtle)",
    fg: "var(--danger-text)",
    border: "var(--danger-text)",
  },
  waiting: {
    label: "Needs you",
    bg: "var(--warn-subtle)",
    fg: "var(--warn-text)",
    border: "var(--warn-border)",
  },
  pending: {
    label: "To do",
    bg: "var(--bg-subtle)",
    fg: "var(--text-muted)",
    border: "var(--border-subtle)",
  },
};

export function ExecutablePlanBlock(props: BlockRenderProps) {
  const over = iterationOfPlanPage(props.page, props.snapshot.iterations);
  return over ? <FinishedPlan iteration={over} /> : <CurrentPlan {...props} />;
}

function CurrentPlan({
  page,
  snapshot,
  onReload,
  onNavigateView,
}: BlockRenderProps) {
  const plan = snapshot.records.plan?.[0]?.data as unknown as
    | ExecutablePlan
    | undefined;
  const report = snapshot.records.report?.[0]?.data as unknown as
    | BuildReport
    | undefined;
  const [busyId, setBusyId] = useState<string | null>(null);
  const [launching, setLaunching] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [planAgent, setPlanAgent] = useState("");
  const [stepAgents, setStepAgents] = useState<Record<string, string>>({});
  const [maxRounds, setMaxRounds] = useState(3);
  const canWrite = mayDo("write");
  const canSend = mayDo("send-work");

  if (!plan) {
    return (
      <div id="section-plan" className="at-surface border p-6">
        <h3 className="text-sm font-semibold">Plan</h3>
        <p className="at-text-support mt-2 text-xs">
          There are no steps yet. Choose Write the plan from the pages, or ask
          an agent for a plan.
        </p>
      </div>
    );
  }

  const totalSteps = plan.steps.length;
  const doneSteps = plan.steps.filter(
    (s) => (s.status ?? "pending") === "done",
  ).length;
  const onHoldSteps = plan.steps.filter((s) => s.status === "on-hold").length;
  const blockedSteps = plan.steps.filter((s) => s.status === "blocked").length;
  const waitingSteps = plan.steps.filter((s) => s.status === "waiting").length;
  const stepTasks = openStepTasks(snapshot.signals, snapshot.initiative.id);
  const actionableSteps = actionableStepsOf(plan, stepTasks);
  const marked = markedByGrilling(grillingOf(snapshot.records, page.slug));
  const grillingNotice =
    actionableSteps.length > 0 ? planGrillingNotice(snapshot, page.slug) : null;
  const archivedSteps = plan.archivedSteps ?? [];
  const needed = neededSteps(
    plan,
    snapshot.pages,
    archivedPlanWork(snapshot.iterations),
  );
  const neededCount = archivedSteps.filter((s) => needed.has(s.id)).length;
  const pct =
    totalSteps === 0 ? 100 : Math.round((doneSteps / totalSteps) * 100);

  const patchStep = async (stepId: string, status: PlanStepStatus) => {
    setBusyId(stepId);
    try {
      await fetch(
        contributorUrl(PLAYBOOK, `plan/steps/${encodeURIComponent(stepId)}`),
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status }),
        },
      );
      onReload();
    } finally {
      setBusyId(null);
    }
  };

  const toggleStep = (step: PlanStep) => {
    const next: PlanStepStatus =
      (step.status ?? "pending") === "done" ? "pending" : "done";
    return patchStep(step.id, next);
  };

  const toggleHold = (step: PlanStep) => {
    const next: PlanStepStatus =
      step.status === "on-hold" ? "pending" : "on-hold";
    return patchStep(step.id, next);
  };

  const runSteps = (stepIds?: readonly string[]) =>
    send("plan/execute", { maxRounds, ...(stepIds ? { stepIds } : {}) });
  const sendBack = (stepId: string) =>
    send(`plan/steps/${encodeURIComponent(stepId)}/send-back`, {});

  const send = async (path: string, body: object) => {
    setLaunching(true);
    setNotice(null);
    try {
      const res = await fetch(contributorUrl(PLAYBOOK, path), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...body,
          agents: Object.fromEntries(
            plan.steps.map((s) => [s.id, stepAgents[s.id] ?? planAgent]),
          ),
        }),
      });
      const { error, missing = [] } = (await res.json()) as {
        readonly error?: string;
        readonly missing?: readonly {
          readonly title: string;
          readonly needs: string;
        }[];
      };
      setNotice(
        error ??
          (missing.length > 0
            ? `Not sent: ${missing.map((m) => `"${m.title}" needs "${m.needs}" first`).join(", ")}.`
            : null),
      );
      onReload();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setLaunching(false);
    }
  };

  const handleArchiveDone = async () => {
    setArchiving(true);
    try {
      await fetch(contributorUrl(PLAYBOOK, "plan/archive-done"), {
        method: "POST",
      });
      onReload();
    } finally {
      setArchiving(false);
    }
  };

  const handleClearArchive = async () => {
    setArchiving(true);
    try {
      await fetch(contributorUrl(PLAYBOOK, "plan/archived"), {
        method: "DELETE",
      });
      setHistoryOpen(false);
      onReload();
    } finally {
      setArchiving(false);
    }
  };

  return (
    <div
      id="section-plan"
      className="space-y-5"
      data-atelier-component="plan-execution-panel"
    >
      {/* Header + Progress + Archive Done + Execute Actionable */}
      <div className="at-surface border p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="at-text-muted font-mono text-[11px] uppercase tracking-wider">
              Plan
            </div>
            <h3 className="mt-1 text-base font-bold tracking-tight">
              <MarkdownViewer content={plan.title} inline />
            </h3>
            {plan.intent && (
              <div className="mt-1.5">
                <RecordText text={plan.intent} size="text" />
              </div>
            )}
          </div>

          <div className="flex max-w-full shrink-0 flex-wrap items-center gap-2">
            {canWrite && doneSteps > 0 && (
              <button
                type="button"
                disabled={archiving}
                onClick={() => void handleArchiveDone()}
                data-atelier-component="archive-done-btn"
                title="Move the finished steps out of the way. They stay at the end of the plan."
                className="at-btn-secondary inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold disabled:opacity-50"
              >
                <Archive className="h-3.5 w-3.5" />
                {archiving ? "Archiving…" : `Archive ${doneSteps} done`}
              </button>
            )}
            {canSend && actionableSteps.length > 0 && (
              <AgentChoice
                label="All steps"
                snapshot={snapshot}
                value={planAgent}
                onChange={(agent) => {
                  setPlanAgent(agent);
                  setStepAgents({});
                }}
              />
            )}
            {canSend && actionableSteps.some(isReview) && (
              <label
                className="at-text-support inline-flex items-center gap-1.5 text-xs"
                title="If a review fails and names the steps to correct, its findings go back to their agents, and the review runs again. After this many rounds, the plan stops and you decide. Each round can cost money."
              >
                Rounds after a failed review
                <select
                  value={maxRounds}
                  onChange={(e) => setMaxRounds(Number(e.target.value))}
                  data-atelier-component="review-rounds"
                  className="at-input border px-2 py-1.5 text-xs"
                >
                  {[0, 1, 2, 3, 4, 5, 10].map((n) => (
                    <option key={n} value={n}>
                      {n === 0 ? "None" : n}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {actionableSteps.length > 0 ? (
              <button
                type="button"
                disabled={!canSend || launching}
                onClick={() => void runSteps()}
                data-atelier-component="execute-plan-btn"
                className="at-btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5" />
                {launching
                  ? "Sending…"
                  : `Execute ${actionableSteps.length} ${actionableSteps.length === 1 ? "step" : "steps"}`}
              </button>
            ) : (
              <span
                className="inline-flex items-center gap-1.5 border px-3 py-1.5 text-xs font-semibold"
                style={{
                  backgroundColor: "var(--positive-subtle)",
                  borderColor: "var(--positive-text)",
                  color: "var(--positive-text)",
                }}
              >
                <Check className="h-3.5 w-3.5" />
                {totalSteps === 0
                  ? "No open steps"
                  : doneSteps === totalSteps
                    ? `All ${totalSteps} steps are done`
                    : stepTasks.size > 0
                      ? "Sent to the agent"
                      : onHoldSteps > 0 && blockedSteps > 0
                        ? `${onHoldSteps} on hold, ${blockedSteps} blocked`
                        : onHoldSteps > 0
                          ? `${onHoldSteps} on hold`
                          : `${blockedSteps} blocked`}
              </span>
            )}
          </div>
        </div>

        {notice && (
          <p
            role="alert"
            data-atelier-component="plan-notice"
            className="mt-3 text-xs"
            style={{ color: "var(--warn-text)" }}
          >
            {notice}
          </p>
        )}

        {/* Progress Bar */}
        <div className="mt-5 space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium">
              {actionableSteps.length} to do
              {onHoldSteps > 0 ? ` · ${onHoldSteps} on hold` : ""}
              {stepTasks.size > waitingSteps
                ? ` · ${stepTasks.size - waitingSteps} with the agent`
                : ""}
              {waitingSteps > 0 ? ` · ${waitingSteps} needs you` : ""}
              {blockedSteps > 0 ? ` · ${blockedSteps} blocked` : ""}
              {doneSteps > 0 ? ` · ${doneSteps} done` : ""}
              {archivedSteps.length > 0
                ? ` · ${archivedSteps.length} archived`
                : ""}
            </span>
            <span className="at-text-muted font-mono">{pct}%</span>
          </div>
          <div className="at-subtle h-2 w-full overflow-hidden">
            <div
              className="h-full transition-all"
              style={{
                width: `${pct}%`,
                backgroundColor:
                  actionableSteps.length === 0
                    ? "var(--positive-text)"
                    : "var(--accent-bg)",
              }}
            />
          </div>
        </div>
      </div>

      {/* Interactive Todo Checklist */}
      {plan.steps.length > 0 && (
        <div id="plan-steps" className="at-surface border p-6">
          <div>
            <h4 className="text-sm font-semibold">
              Steps ({doneSteps} of {totalSteps} done)
            </h4>
            <p className="at-text-muted mt-0.5 text-xs">
              Mark a step as done yourself, put it on hold, or send it to an
              agent.
            </p>
            {canSend && grillingNotice && (
              <p
                className="mt-2 border px-3 py-2 text-xs"
                style={{
                  backgroundColor: "var(--warn-subtle)",
                  borderColor: "var(--warn-border)",
                  color: "var(--warn-text)",
                }}
                data-atelier-component="plan-not-grilled"
              >
                {grillingNotice}
              </p>
            )}
            {canSend && lacksReview(plan.steps) && (
              <p
                className="mt-2 border px-3 py-2 text-xs"
                style={{
                  backgroundColor: "var(--warn-subtle)",
                  borderColor: "var(--warn-border)",
                  color: "var(--warn-text)",
                }}
                data-atelier-component="plan-without-review"
              >
                This plan changes code, but no upcoming step reviews it. You can
                still execute it, or ask for a review step in a comment.
              </p>
            )}
          </div>

          <div className="at-border-subtle mt-4 divide-y">
            {plan.steps.map((step, idx) => {
              const status: PlanStepStatus = step.status ?? "pending";
              const isDone = status === "done";
              const task = stepTasks.get(step.id);
              const taskStatus = task?.status;
              const after =
                status === "blocked" && !task
                  ? leftBehind(plan, step.id, (id) => stepTasks.has(id))
                  : [];
              const toFix =
                status === "blocked" && !task
                  ? (step.result?.about ?? []).map((id) => ({
                      id,
                      title:
                        [...plan.steps, ...archivedSteps].find(
                          (s) => s.id === id,
                        )?.title ?? id,
                    }))
                  : [];
              const badge = PLAN_STEP_BADGE[status] ?? PLAN_STEP_BADGE.pending;
              return (
                <div
                  key={step.id}
                  id={stepAnchor(step.id)}
                  className="at-border-subtle flex items-start gap-3 py-3.5 first:pt-0 last:pb-0"
                >
                  <button
                    type="button"
                    disabled={!canWrite || busyId === step.id}
                    onClick={() => void toggleStep(step)}
                    aria-label={
                      isDone
                        ? `Mark ${step.title} pending`
                        : `Mark ${step.title} done`
                    }
                    className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center border transition"
                    style={
                      isDone
                        ? {
                            backgroundColor: "var(--positive-subtle)",
                            borderColor: "var(--positive-text)",
                            color: "var(--positive-text)",
                          }
                        : {
                            backgroundColor: "var(--bg-subtle)",
                            borderColor: "var(--border-default)",
                            color: "var(--text-muted)",
                          }
                    }
                  >
                    {isDone ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : status === "on-hold" ? (
                      <PauseCircle className="h-3.5 w-3.5" />
                    ) : status === "in-progress" ? (
                      <Clock className="h-3 w-3" />
                    ) : status === "blocked" ? (
                      <XCircle className="h-3 w-3" />
                    ) : (
                      <Circle className="h-2.5 w-2.5 opacity-30" />
                    )}
                  </button>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="at-text-muted font-mono text-[11px]">
                          #{idx + 1}
                        </span>
                        <span
                          className={`text-sm font-medium ${
                            isDone
                              ? "line-through opacity-65"
                              : status === "on-hold"
                                ? "opacity-75"
                                : ""
                          }`}
                          style={{ color: "var(--text-default)" }}
                        >
                          <MarkdownViewer content={step.title} inline />
                        </span>
                        <span
                          className="border px-1.5 py-0.5 text-[10px] font-semibold"
                          style={{
                            backgroundColor: badge.bg,
                            color: badge.fg,
                            borderColor: badge.border,
                          }}
                        >
                          {badge.label}
                        </span>
                        {marked.has(step.id) && (
                          <span
                            data-atelier-component="plan-step-grilling-mark"
                            className="border px-1.5 py-0.5 text-[10px] font-semibold"
                            style={{
                              backgroundColor: "var(--accent-subtle)",
                              color: "var(--accent-text)",
                              borderColor: "var(--accent-bg)",
                            }}
                          >
                            {GRILLING_MARK}
                          </span>
                        )}
                        {(taskStatus === "running" ||
                          taskStatus === "ready") && (
                          <span
                            className="border px-1.5 py-0.5 text-[10px] font-semibold"
                            style={{
                              backgroundColor: "var(--accent-subtle)",
                              color: "var(--accent-text)",
                              borderColor: "var(--accent-bg)",
                            }}
                          >
                            {taskStatus === "running"
                              ? "Agent working"
                              : "Waiting for an agent"}
                          </span>
                        )}
                        {!task &&
                          (isDone || status === "blocked") &&
                          handledBy(snapshot, PLAN_STEP_ORIGIN, step.id) && (
                            <span
                              data-atelier-component="plan-step-agent"
                              className="at-text-muted text-[11px]"
                            >
                              {handledBy(snapshot, PLAN_STEP_ORIGIN, step.id)}
                            </span>
                          )}
                        {task && (
                          <span className="at-text-muted text-[11px]">
                            <TaskWaitNotice
                              snapshot={snapshot}
                              task={task}
                              readOnly={!canSend}
                            />
                          </span>
                        )}
                      </div>

                      {canWrite && !isDone && (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={busyId === step.id}
                            onClick={() => void toggleHold(step)}
                            data-atelier-component="toggle-step-hold-btn"
                            title={
                              status === "on-hold"
                                ? "Resume step so the agent can execute it"
                                : "Put step on hold so the agent skips it during execution"
                            }
                            className="at-btn-secondary inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold disabled:opacity-50"
                          >
                            {status === "on-hold" ? (
                              <>
                                <PlayCircle className="h-3 w-3" />
                                Resume
                              </>
                            ) : (
                              <>
                                <PauseCircle className="h-3 w-3" />
                                Hold
                              </>
                            )}
                          </button>
                          {task && taskStatus === "ready" && (
                            <button
                              type="button"
                              onClick={() =>
                                void cancelSignal(
                                  task.id.slice(0, task.id.lastIndexOf(".")),
                                  task.id,
                                )
                                  .catch((err) => setNotice(String(err)))
                                  .finally(onReload)
                              }
                              title="Withdraw this step. You can send it again later."
                              className="at-btn-secondary px-2 py-1 text-[11px] font-semibold"
                            >
                              Cancel
                            </button>
                          )}
                          {toFix.length > 0 && (
                            <button
                              type="button"
                              disabled={launching}
                              onClick={() => void sendBack(step.id)}
                              data-atelier-component="send-back-btn"
                              title={`Send the findings to ${toFix.map((s) => `"${s.title}"`).join(", ")}. This step and the ones after it run again afterwards.`}
                              className="at-btn-primary px-2 py-1 text-[11px] font-semibold disabled:opacity-50"
                            >
                              Fix{" "}
                              {toFix.length === 1
                                ? `“${toFix[0]?.title}”`
                                : `${toFix.length} steps`}{" "}
                              and check again
                            </button>
                          )}
                          {after.length > 0 && (
                            <button
                              type="button"
                              disabled={launching}
                              onClick={() => void runSteps([step.id, ...after])}
                              title="Also send the steps that were left open because of this one"
                              className="at-btn-secondary px-2 py-1 text-[11px] font-semibold disabled:opacity-50"
                            >
                              Try again with {after.length} more
                            </button>
                          )}
                          {status !== "on-hold" && !task && (
                            <AgentChoice
                              compact
                              snapshot={snapshot}
                              value={stepAgents[step.id] ?? planAgent}
                              onChange={(agent) =>
                                setStepAgents((all) => ({
                                  ...all,
                                  [step.id]: agent,
                                }))
                              }
                              auto={{ role: step.role }}
                            />
                          )}
                          {status !== "on-hold" && !taskStatus && (
                            <button
                              type="button"
                              disabled={launching}
                              onClick={() => void runSteps([step.id])}
                              className="at-btn-secondary inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold disabled:opacity-50"
                            >
                              <Sparkles
                                className="h-3 w-3"
                                style={{ color: "var(--accent-text)" }}
                              />
                              {status === "blocked" ? "Try again" : "Run step"}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                    <CarriesOut step={step} snapshot={snapshot} />
                    {step.description && (
                      <div className="mt-1">
                        <RecordText text={step.description} size="detail" />
                      </div>
                    )}
                    <StepRequirements step={step} plan={plan} />
                    {step.note && (
                      <div className="mt-1">
                        <RecordText
                          text={`${status === "blocked" ? "Reason" : "Note"}: ${step.note}`}
                          size="note"
                          muted
                        />
                      </div>
                    )}
                    {step.findings && status === "pending" && (
                      <div className="mt-1">
                        <RecordText
                          text={`${step.findings.from === step.id ? "To check again:" : "To fix:"} ${step.findings.text}`}
                          size="note"
                          muted
                        />
                      </div>
                    )}
                    <RoundsOfReview
                      step={step}
                      steps={[...plan.steps, ...archivedSteps]}
                    />
                    <SavedBy
                      className="mt-1"
                      names={{
                        [STEP_DID[status] ?? "Last changed"]: step.changedBy,
                        "Being worked on": task?.claimedBy,
                      }}
                    />
                    {step.result && <StepResult result={step.result} />}
                    {status === "waiting" &&
                      awaitedRecords(step).map((ref) => (
                        <p key={ref.id} className="mt-1 text-xs">
                          <AwaitedRecordLink
                            snapshot={snapshot}
                            waitsFor={ref}
                            onOpen={onNavigateView}
                          />
                        </p>
                      ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <BuildReportBlock
        plan={plan}
        report={report}
        savedBy={snapshot.records.report?.[0]?.updatedBy}
      />

      {/* Completed History Archive */}
      {archivedSteps.length > 0 && (
        <div
          id="plan-archive"
          data-atelier-component="plan-archive-panel"
          className="at-surface border p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setHistoryOpen((o) => !o)}
              className="flex items-center gap-2 text-left text-xs font-semibold"
            >
              {historyOpen ? (
                <ChevronDown className="at-text-muted h-4 w-4" />
              ) : (
                <ChevronRight className="at-text-muted h-4 w-4" />
              )}
              <Archive className="at-text-muted h-3.5 w-3.5" />
              <span>Archived steps ({archivedSteps.length})</span>
            </button>
            {canWrite && (
              <button
                type="button"
                disabled={archiving || neededCount === archivedSteps.length}
                onClick={() => void handleClearArchive()}
                className="at-btn-secondary inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold disabled:opacity-50"
                title="Delete the archived steps for good"
              >
                <Trash2 className="h-3 w-3" />
                Delete archived steps
              </button>
            )}
          </div>
          {canWrite && neededCount > 0 && (
            <p className="at-text-muted mt-2 text-[11px]">
              {neededCount === 1
                ? "1 step stays when you delete them, because it shows that the work for a page is done."
                : `${neededCount} steps stay when you delete them, because they show that the work for a page is done.`}{" "}
              You can delete {neededCount === 1 ? "it" : "them"} once an
              iteration has the page.
            </p>
          )}
          {historyOpen && (
            <div className="at-border-subtle mt-3 divide-y">
              {archivedSteps.map((step) => (
                <div
                  key={step.id}
                  className="at-border-subtle flex items-start justify-between gap-3 py-2.5 text-xs first:pt-0 last:pb-0"
                >
                  <div className="min-w-0 flex-1">
                    <div className="font-medium line-through opacity-75">
                      <MarkdownViewer content={step.title} inline />
                    </div>
                    <CarriesOut step={step} snapshot={snapshot} />
                    {step.description && (
                      <div className="mt-0.5 opacity-75">
                        <RecordText text={step.description} size="detail" />
                      </div>
                    )}
                    {step.note && (
                      <div className="mt-0.5">
                        <RecordText
                          text={`Note: ${step.note}`}
                          size="note"
                          muted
                        />
                      </div>
                    )}
                    <SavedBy
                      className="mt-0.5"
                      names={{ Finished: step.changedBy }}
                    />
                  </div>
                  {step.completedAt && (
                    <span className="at-text-muted shrink-0 font-mono text-[10px]">
                      {step.completedAt.slice(0, 10)}
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Domain Invariants */}
      {plan.invariants.length > 0 && (
        <div id="plan-invariants" className="at-surface border p-6">
          <h4 className="flex items-center gap-2 text-sm font-semibold">
            <ShieldCheck
              className="h-4 w-4"
              style={{ color: "var(--accent-text)" }}
            />
            Invariants ({plan.invariants.length})
          </h4>
          <p className="at-text-muted mt-0.5 text-xs">
            What must always be true, whatever the steps change.
          </p>
          <ol className="at-border-subtle mt-4 divide-y">
            {plan.invariants.map((inv, idx) => (
              <li
                key={inv}
                className="at-border-subtle flex items-start gap-3 py-3 first:pt-0 last:pb-0"
              >
                <span className="at-subtle at-text-muted mt-0.5 inline-flex h-5 min-w-5 shrink-0 items-center justify-center border px-1 font-mono text-[10px] font-semibold">
                  {idx + 1}
                </span>
                <div className="min-w-0 flex-1">
                  <RecordText text={inv} size="detail" />
                </div>
              </li>
            ))}
          </ol>
        </div>
      )}

      {/* Verification Checks */}
      {plan.checks.length > 0 && (
        <div id="plan-checks" className="at-surface border p-6">
          <h4 className="flex items-center gap-2 text-sm font-semibold">
            <Terminal
              className="h-4 w-4"
              style={{ color: "var(--accent-text)" }}
            />
            Checks ({plan.checks.length})
          </h4>
          <p className="at-text-muted mt-0.5 text-xs">
            These have to pass, or the build report cannot say that the plan
            worked.
          </p>
          <div className="at-border-subtle mt-4 divide-y">
            {plan.checks.map((chk) => (
              <div
                key={chk.id}
                className="at-border-subtle flex flex-wrap items-start justify-between gap-3 py-3 first:pt-0 last:pb-0"
              >
                <div className="min-w-0 flex-1">
                  <span
                    className="at-subtle inline-block border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase"
                    style={{ color: "var(--accent-text)" }}
                  >
                    {chk.kind}
                  </span>
                  <div className="mt-1.5">
                    <RecordText
                      text={chk.description ?? chk.label ?? chk.id}
                      size="detail"
                    />
                  </div>
                </div>
                {chk.command && (
                  <code className="at-subtle shrink-0 border px-2.5 py-1 font-mono text-xs">
                    {chk.command}
                  </code>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
