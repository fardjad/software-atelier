import { MarkdownViewer, SavedBy } from "../../../../../client.ts";
import type { ActorRef } from "../../../../../model/index.ts";
import type {
  BuildReport,
  ExecutablePlan,
  PlanStep,
} from "../../../model/plans/index.ts";
import { RecordText } from "../shared/RecordText.tsx";

/** What kind of work a step is, what has to come first, and when it is done. */
export function StepRequirements({
  step,
  plan,
}: {
  readonly step: PlanStep;
  readonly plan: ExecutablePlan;
}) {
  const isDone = step.status === "done";
  const nameOf = (id: string) => {
    const index = plan.steps.findIndex((s) => s.id === id);
    if (index >= 0) return `#${index + 1} ${plan.steps[index]?.title}`;
    return plan.archivedSteps?.find((s) => s.id === id)?.title ?? id;
  };
  // A finished step from before roles existed does not need one any more.
  if (isDone && !step.role) return null;
  return (
    <div
      data-atelier-component="plan-step-requirements"
      className="at-text-muted mt-1.5 space-y-1 text-[11px]"
    >
      <p>
        {step.role ? (
          <>
            Role{" "}
            <code style={{ color: "var(--text-default)" }}>{step.role}</code>
          </>
        ) : (
          "No role, so only external agents take this step"
        )}
        {step.dependsOn && step.dependsOn.length > 0 && (
          <> · After {step.dependsOn.map(nameOf).join(", ")}</>
        )}
      </p>
      {step.acceptance &&
        step.acceptance.length > 0 &&
        !step.result?.checks && (
          <ul className="list-disc space-y-0.5 pl-4">
            {step.acceptance.map((text) => (
              <li key={text}>
                <MarkdownViewer content={text} inline />
              </li>
            ))}
          </ul>
        )}
    </div>
  );
}

const CHECK_RESULTS = {
  passed: { label: "Passed", color: "var(--positive-text)" },
  failed: { label: "Failed", color: "var(--danger-text)" },
  "not-run": { label: "Not run", color: "var(--warn-text)" },
} as const;

function CheckLabel({
  result,
}: {
  readonly result: keyof typeof CHECK_RESULTS;
}) {
  const { label, color } = CHECK_RESULTS[result];
  return (
    <span className="font-semibold" style={{ color }}>
      {label}
    </span>
  );
}

const REPORT_STATUS: Readonly<Record<BuildReport["status"], string>> = {
  pending: "Not finished",
  passed: "Passed",
  partial: "Partly done",
  blocked: "Blocked",
};

/** What the last execution of the plan came to. */
export function BuildReportBlock({
  plan,
  report,
  savedBy,
}: {
  readonly plan: ExecutablePlan;
  readonly report: BuildReport | undefined;
  readonly savedBy: ActorRef | undefined;
}) {
  if (!report?.summary) return null;
  const lists = [
    { title: "Not done yet", items: report.remainingWork ?? [] },
    { title: "Blocked by", items: report.blockers ?? [] },
    { title: "Different from the plan", items: report.deviations ?? [] },
  ].filter((l) => l.items.length > 0);
  return (
    <div
      id="plan-report"
      data-atelier-component="build-report"
      className="at-surface scroll-mt-20 border p-6 text-xs"
    >
      <h4 className="text-sm font-semibold">
        Build report: {REPORT_STATUS[report.status] ?? report.status}
      </h4>
      <p className="at-text-muted mt-0.5 text-[11px]">
        {new Date(report.updatedAt).toLocaleString()}
      </p>
      <SavedBy names={{ Saved: savedBy }} />
      <div className="mt-2">
        <RecordText text={report.summary} size="xs" />
      </div>
      {(report.checkResults ?? []).length > 0 && (
        <ul className="mt-3 space-y-1">
          {report.checkResults.map(({ checkId, passed, notRun, details }) => {
            const check = plan.checks.find((c) => c.id === checkId);
            return (
              <li key={checkId} title={check?.description}>
                <CheckLabel
                  result={notRun ? "not-run" : passed ? "passed" : "failed"}
                />{" "}
                <MarkdownViewer content={check?.label ?? checkId} inline />
                {details && (
                  <span className="at-text-muted">
                    : <MarkdownViewer content={details} inline />
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {lists.map(({ title, items }) => (
        <div key={title} className="mt-3">
          <h5 className="font-semibold">{title}</h5>
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            {items.map((item) => (
              <li key={item}>
                <MarkdownViewer content={item} inline />
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

/** How often the findings of a review went back, and why it stopped. */
export function RoundsOfReview({
  step: { rounds, status, result },
  steps,
}: {
  readonly step: PlanStep;
  readonly steps: readonly PlanStep[];
}) {
  if (!rounds) return null;
  const { max, sent } = rounds;
  const titleOf = (id: string) => steps.find((s) => s.id === id)?.title ?? id;
  const stopped =
    status !== "blocked" || max === 0
      ? null
      : !result?.about?.length
        ? "The review names no step to correct, so the plan stopped and you decide."
        : sent.length >= max
          ? `${max === 1 ? "The only round is" : `All ${max} rounds are`} used, so the plan stopped and you decide.`
          : "A step to correct cannot start now, so the plan stopped and you decide.";
  if (sent.length === 0 && !stopped) return null;
  return (
    <div
      data-atelier-component="review-rounds-done"
      className="at-text-muted mt-1 space-y-1 text-[11px]"
    >
      {sent.length > 0 && (
        <details>
          <summary className="cursor-pointer">
            Findings sent back: {sent.length}
            {sent.length <= max ? ` of ${max}` : ""}{" "}
            {Math.max(sent.length, max) === 1 ? "round" : "rounds"}
          </summary>
          <ol className="mt-1 space-y-2 pl-4">
            {sent.map(({ at, text, about, by }, i) => (
              <li key={at}>
                <span className="font-semibold">
                  Round {i + 1}, to{" "}
                  {about.map((id) => `“${titleOf(id)}”`).join(", ")}
                </span>
                <RecordText text={text} size="note" muted />
                <SavedBy names={{ "Sent back": by }} />
              </li>
            ))}
          </ol>
        </details>
      )}
      {stopped && <p>{stopped}</p>}
    </div>
  );
}

/** What an agent left behind for others, next to its summary. */
export function StepResult({
  result: { next, changes, checks = [] },
}: {
  readonly result: NonNullable<PlanStep["result"]>;
}) {
  const names = [...(changes?.files ?? []), ...(changes?.artifacts ?? [])];
  const total = changes ? changes.fileCount + changes.artifacts.length : 0;
  return (
    <div
      data-atelier-component="plan-step-result"
      className="at-text-muted mt-1 space-y-1 text-[11px]"
    >
      {checks.length > 0 && (
        <ul className="space-y-0.5">
          {checks.map(({ check, result, note }) => (
            <li key={check}>
              <CheckLabel result={result} />{" "}
              <MarkdownViewer content={check} inline />
              {note && (
                <>
                  {" ("}
                  <MarkdownViewer content={note} inline />
                  {")"}
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {next && (
        <RecordText text={`For the next agent: ${next}`} size="note" muted />
      )}
      {total > 0 && (
        <details>
          <summary className="cursor-pointer">
            {total === 1 ? "1 change" : `${total} changes`} while it ran
          </summary>
          <ul className="mt-1 space-y-0.5 pl-4 font-mono text-[10px]">
            {names.map((name) => (
              <li key={name} className="break-all">
                {name}
              </li>
            ))}
            {total > names.length && <li>and {total - names.length} more</li>}
          </ul>
        </details>
      )}
    </div>
  );
}
