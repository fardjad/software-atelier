/** What a measure says: its goal, its results, and how an agent finds them. */
import {
  Check,
  CircleDashed,
  Clock,
  type LucideIcon,
  TriangleAlert,
  X,
} from "lucide-react";
import { subjectOf } from "../../../../../client.ts";
import {
  goalText,
  hasPrompt,
  isMet,
  type MeasuredGoal,
  type MeasureResult,
  type MeasureState,
  resultText,
} from "../../../model/impact/index.ts";
import { RecordText } from "../shared/RecordText.tsx";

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

/** Shows if somebody changed the goal after the result. */
function EarlierGoal({
  result,
  goal,
}: {
  readonly result: MeasureResult;
  readonly goal: string;
}) {
  const then = goalText(result.goal);
  return then === goal ? null : (
    <p className="at-text-muted text-xs">The goal was then: {then}</p>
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
            </p>
            <EarlierGoal result={result} goal={goal} />
          </li>
        ))}
      </ol>
    </details>
  );
}

export function MeasureFacts({
  goal: { measure, state, result },
  titleId,
}: {
  readonly goal: MeasuredGoal;
  /** The id for the element with its name. */
  readonly titleId: string;
}) {
  const { name, lastTry, prompt = "", notBefore } = measure;
  const { icon: Icon, color, text } = STATES[state];
  const goal = goalText(measure.goal);
  const others = measure.results.filter((r) => r !== result).reverse();
  return (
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
      {result && (
        <>
          <Result result={result} />
          <EarlierGoal result={result} goal={goal} />
        </>
      )}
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
    </>
  );
}
