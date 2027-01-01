import {
  Check,
  CircleDashed,
  Clock,
  type LucideIcon,
  TriangleAlert,
  X,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import {
  type ClientSnapshot,
  ConfirmDialog,
  deleteRecord,
  InitiativeLink,
  mayDo,
  subjectOf,
} from "../../../../../client.ts";
import { recordAnchor, type Task } from "../../../../../model/index.ts";
import {
  goalText,
  hasPrompt,
  isMet,
  MEASURES,
  type MeasuredGoal,
  type MeasureResult,
  type MeasureState,
  measureArtifact,
  resultText,
} from "../../../model/impact/index.ts";
import { PLAYBOOK } from "../shared/contributor.ts";
import { RecordText } from "../shared/RecordText.tsx";
import { runOperation } from "../shared/run-operation.ts";
import { ActionError, useAction } from "../shared/use-action.tsx";
import { useFocusBack } from "../shared/use-focus-back.ts";
import { MeasureForm } from "./measure-form.tsx";
import { ResultForm } from "./result-form.tsx";

/** Each state has its own shape, so that nobody has to tell colors apart. */
const STATES: Readonly<
  Record<
    MeasureState,
    { readonly icon: LucideIcon; readonly color: string; readonly text: string }
  >
> = {
  met: { icon: Check, color: "var(--positive-text)", text: "Met" },
  "not-met": { icon: X, color: "var(--danger-text)", text: "Not met" },
  waits: { icon: Clock, color: "var(--text-support)", text: "Waits" },
  "not-measured": {
    icon: CircleDashed,
    color: "var(--warn-text)",
    text: "Not measured",
  },
};

const day = (time: string): string =>
  new Date(time).toLocaleDateString("en-GB", { dateStyle: "long" });

const BUTTON =
  "at-btn-secondary px-2 py-0.5 text-xs font-semibold disabled:opacity-40";

function Result({ result }: { readonly result: MeasureResult }) {
  const { at, by, evidence } = result;
  return (
    <>
      <p className="text-xs">
        <strong className="text-sm">{resultText(result)}</strong>
        <span className="at-text-muted">
          {" "}
          on <time dateTime={at}>{day(at)}</time>
          {by && ` by ${subjectOf(by).replace(/^You$/, "you")}`}
        </span>
      </p>
      {evidence && <RecordText text={evidence} size="xs" muted />}
    </>
  );
}

function Results({
  title,
  results,
  goal,
}: {
  readonly title: string;
  /** The newest first. */
  readonly results: readonly MeasureResult[];
  /** The goal of now. A result for another one says for which. */
  readonly goal: string;
}) {
  return (
    <details className="text-xs">
      <summary className="at-text-support cursor-pointer font-medium select-none">
        {title} ({results.length})
      </summary>
      <ol className="mt-2 space-y-2 pl-4">
        {results.map((result) => (
          <li
            key={`${result.at} ${result.value}`}
            className="at-border-subtle border-l pl-3"
          >
            <Result result={result} />
            <p className="at-text-muted">
              {isMet(result.goal, result) ? "Met" : "Not met"}
              {goalText(result.goal) !== goal &&
                `. The goal was: ${goalText(result.goal)}`}
            </p>
          </li>
        ))}
      </ol>
    </details>
  );
}

export function MeasureCard({
  goal: { measure, state, result },
  task,
  snapshot,
  onReload,
}: {
  readonly goal: MeasuredGoal;
  /** The unfinished task that measures it. */
  readonly task: Task | undefined;
  readonly snapshot: ClientSnapshot;
  readonly onReload: () => void;
}) {
  const [open, setOpen] = useState<"edit" | "result" | "delete" | null>(null);
  const { busy, error, run } = useAction(onReload);
  const buttonOf = useFocusBack(open);
  const close = () => setOpen(null);
  const { id, name, page, lastTry, prompt = "", notBefore } = measure;
  const { icon: Icon, color, text } = STATES[state];
  const goal = goalText(measure.goal);
  const others = measure.results.filter((r) => r !== result).reverse();
  const titleId = `${recordAnchor(id)}-name`;

  const box = (children: ReactNode) => (
    <article
      id={recordAnchor(id)}
      aria-labelledby={titleId}
      data-atelier-component="measure"
      data-atelier-artifact={measureArtifact(measure)}
      className="at-surface space-y-2.5 border p-4"
    >
      {children}
    </article>
  );

  if (open === "edit") {
    return box(
      <MeasureForm
        page={page}
        measure={measure}
        titleId={titleId}
        snapshot={snapshot}
        onSaved={onReload}
        onClose={close}
      />,
    );
  }
  return box(
    <>
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
        <h3 id={titleId} className="min-w-0 text-sm font-semibold">
          {name}
        </h3>
        <span
          className="inline-flex items-center gap-1 text-xs font-semibold"
          style={{ color }}
        >
          <Icon aria-hidden className="h-3.5 w-3.5 shrink-0" />
          {state === "waits" && notBefore
            ? `${text} until ${day(notBefore)}`
            : text}
        </span>
      </div>
      <p className="at-text-support text-xs">Goal: {goal}</p>
      {result && <Result result={result} />}
      {lastTry && (
        <p
          className="flex items-start gap-1.5 text-xs"
          style={{ color: "var(--warn-text)" }}
        >
          <TriangleAlert aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span className="min-w-0 break-words">
            The last try on {day(lastTry.at)} found no result: {lastTry.reason}
          </span>
        </p>
      )}
      {others.length > 0 && (
        <Results
          title={result ? "Other results" : "Results that do not count"}
          results={others}
          goal={goal}
        />
      )}
      {hasPrompt(measure) && (
        <details className="text-xs">
          <summary className="at-text-support cursor-pointer font-medium select-none">
            How an agent finds it
          </summary>
          <div className="mt-2">
            <RecordText text={prompt} size="xs" />
          </div>
        </details>
      )}
      <div className="flex flex-wrap items-center gap-1.5 empty:hidden">
        {task ? (
          <InitiativeLink
            path={`/agents/tasks/${encodeURIComponent(task.id)}`}
            className="mr-1 text-xs font-semibold underline underline-offset-2"
          >
            {task.status === "running"
              ? "An agent is measuring this"
              : "Sent to an agent"}
          </InitiativeLink>
        ) : (
          hasPrompt(measure) &&
          mayDo("send-work") && (
            <button
              type="button"
              disabled={busy}
              aria-describedby={titleId}
              onClick={() =>
                void run(() =>
                  runOperation("update-impact", { page, measures: [id] }),
                )
              }
              className={BUTTON}
            >
              Update
            </button>
          )
        )}
        {mayDo("write") && open !== "result" && (
          <>
            <button
              ref={buttonOf("result")}
              type="button"
              aria-describedby={titleId}
              onClick={() => setOpen("result")}
              className={BUTTON}
            >
              Enter a result
            </button>
            <button
              ref={buttonOf("edit")}
              type="button"
              aria-describedby={titleId}
              onClick={() => setOpen("edit")}
              className={BUTTON}
            >
              Edit
            </button>
            <button
              type="button"
              aria-describedby={titleId}
              disabled={busy}
              onClick={() => setOpen("delete")}
              className={BUTTON}
            >
              Delete
            </button>
          </>
        )}
      </div>
      <ActionError error={error} />
      {open === "result" && (
        <ResultForm measure={measure} onSaved={onReload} onClose={close} />
      )}
      <ConfirmDialog
        open={open === "delete"}
        title={`Delete "${name}"?`}
        description={
          measure.results.length > 0
            ? `Its results (${measure.results.length}) are deleted too.`
            : "It has no results yet."
        }
        onConfirm={() => {
          close();
          void run(() => deleteRecord(PLAYBOOK, MEASURES, id));
        }}
        onCancel={close}
      />
    </>,
  );
}
