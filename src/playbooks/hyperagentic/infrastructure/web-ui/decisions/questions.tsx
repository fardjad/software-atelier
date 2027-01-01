import { useState } from "react";
import {
  AgentChoice,
  type BlockRenderProps,
  type ClientSnapshot,
  contributorUrl,
  MarkdownViewer,
  mayDo,
  type PlaceholderRenderProps,
  SavedBy,
  type SidebarViewSpec,
  subjectOf,
  useDraft,
} from "../../../../../client.ts";
import {
  awaitedRecords,
  recordAnchor,
  recordArtifactId,
} from "../../../../../model/index.ts";
import { openQuestionsOn, restingIn } from "../../../model/chains/index.ts";
import type { Question } from "../../../model/decisions/index.ts";
import type { Grilling } from "../../../model/grilling/index.ts";
import { PLAYBOOK } from "../shared/contributor.ts";
import { RecordText } from "../shared/RecordText.tsx";
import { RemovedWith } from "./removed-with.tsx";

export function QuestionCardList({
  questions,
  snapshot,
  onReload,
}: {
  readonly questions: readonly Question[];
  readonly snapshot: ClientSnapshot;
  readonly onReload: () => void;
}) {
  if (questions.length === 0) return null;
  return (
    <div className="space-y-3">
      {questions.map((q) => (
        <OpenQuestion
          key={q.id}
          question={q}
          snapshot={snapshot}
          onReload={onReload}
        />
      ))}
    </div>
  );
}

interface OpenQuestionProps {
  readonly question: Question;
  readonly snapshot: ClientSnapshot;
  readonly onReload: () => void;
}

const OpenQuestion = (props: OpenQuestionProps) =>
  mayDo("decide") ? (
    <QuestionCard {...props} />
  ) : (
    <UnansweredQuestion question={props.question} />
  );

/** For somebody who cannot answer it. */
const UnansweredQuestion = ({ question }: { readonly question: Question }) => (
  <div
    id={recordAnchor(question.id)}
    className="at-subtle space-y-2 border p-4 text-xs"
  >
    <div className="font-semibold">{question.title}</div>
    {question.prompt && <RecordText text={question.prompt} />}
    {question.options.length > 0 && (
      <ul className="list-disc space-y-0.5 pl-5">
        {question.options.map((o) => (
          <li key={o.id}>{o.label}</li>
        ))}
      </ul>
    )}
    <p className="at-text-muted">It was not answered yet.</p>
  </div>
);

const NO_ANSWER: { readonly picks: readonly string[]; readonly note: string } =
  { picks: [], note: "" };

function QuestionCard({ question: q, snapshot, onReload }: OpenQuestionProps) {
  const [answer, setAnswer] = useDraft(`answer:${q.id}`, NO_ANSWER);
  const { picks: chosen, note } = answer;
  const isMulti = q.kind === "multi-choice";
  const [agent, setAgent] = useState("");
  // Work that waits for this answer goes on with the agent that asked.
  const isAwaited =
    snapshot.signals.some((s) =>
      s.tasks.some(
        (t) =>
          t.status === "waiting" &&
          awaitedRecords(t).some(
            (r) => r.collection === "questions" && r.id === q.id,
          ),
      ),
    ) ||
    (snapshot.records.grillings ?? []).some((r) => {
      const { status, rounds } = r.data as unknown as Grilling;
      return status === "running" && rounds.at(-1)?.questions.includes(q.id);
    });

  const submitAnswer = async () => {
    const res = await fetch(
      contributorUrl(PLAYBOOK, `questions/${q.id}/answer`),
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          selectedOptionIds: chosen,
          freeText: note,
          emitSignal: true,
          ...(agent && !isAwaited ? { agent } : {}),
        }),
      },
    );
    if (res.ok) setAnswer(NO_ANSWER);
    onReload();
  };

  return (
    <div
      id={recordAnchor(q.id)}
      data-atelier-artifact={recordArtifactId("questions", q.id)}
      className="at-surface space-y-2.5 border p-4 text-xs"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-[15px] font-bold">
          <MarkdownViewer content={q.title} inline />
        </span>
        <span
          className="shrink-0 whitespace-nowrap border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase"
          style={
            q.reversalCost === "one-way"
              ? {
                  backgroundColor: "var(--danger-subtle)",
                  borderColor: "var(--danger-border)",
                  color: "var(--danger-text)",
                }
              : {
                  backgroundColor: "var(--bg-subtle)",
                  borderColor: "var(--border-default)",
                  color: "var(--text-support)",
                }
          }
        >
          {q.reversalCost === "one-way" ? "One-way door" : "Cheap"}
        </span>
      </div>
      <SavedBy names={{ Asked: q.askedBy }} />
      {q.prompt && <RecordText text={q.prompt} />}
      {q.options.length > 0 && (
        <div className="space-y-1.5">
          {q.options.map((opt) => {
            const checked = chosen.includes(opt.id);
            return (
              <label
                key={opt.id}
                className="at-subtle flex cursor-pointer items-start gap-2.5 border p-3"
              >
                <input
                  className="mt-1 shrink-0"
                  type={isMulti ? "checkbox" : "radio"}
                  name={`q-${q.id}`}
                  checked={checked}
                  onChange={() => {
                    setAnswer((current) => ({
                      ...current,
                      picks: !isMulti
                        ? [opt.id]
                        : checked
                          ? current.picks.filter((x) => x !== opt.id)
                          : [...current.picks, opt.id],
                    }));
                  }}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-[14px] font-semibold">
                    <MarkdownViewer content={opt.label} inline />
                    {opt.recommended && (
                      <span
                        className="shrink-0 whitespace-nowrap border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase"
                        style={{
                          backgroundColor: "var(--accent-subtle)",
                          borderColor: "var(--accent-bg)",
                          color: "var(--accent-text)",
                        }}
                      >
                        Recommended
                      </span>
                    )}
                  </div>
                  {opt.description && (
                    <div className="mt-1">
                      <RecordText text={opt.description} size="detail" />
                    </div>
                  )}
                </div>
              </label>
            );
          })}
        </div>
      )}
      <div className="flex items-center gap-2">
        <input
          type="text"
          value={note}
          onChange={(e) =>
            setAnswer((current) => ({ ...current, note: e.target.value }))
          }
          placeholder="Add a note, or write your own answer"
          className="at-input min-w-0 flex-1 px-2.5 py-1.5 text-xs"
        />
        {!isAwaited && (
          <AgentChoice
            compact
            snapshot={snapshot}
            value={agent}
            onChange={setAgent}
            auto={
              q.askedIn === "cli"
                ? { external: true }
                : {
                    action:
                      chosen.length > 0 && !note.trim()
                        ? "record-choice"
                        : "answer-question",
                  }
            }
          />
        )}
        <button
          type="button"
          onClick={() => void submitAnswer()}
          className="at-btn-primary px-3 py-1.5 text-xs font-semibold"
        >
          Answer
        </button>
      </div>
    </div>
  );
}

/** One question, on the page that it is about. After the answer, the page still says what it was. */
export function QuestionPlaceholder({
  id,
  snapshot,
  readOnly = false,
}: PlaceholderRenderProps) {
  const found = snapshot?.records.questions?.find((r) => r.id === id);
  if (!snapshot || !found) {
    return (
      <div className="at-subtle at-text-muted border px-3 py-2 font-mono text-xs">
        This question is not there: <code>{id}</code>
      </div>
    );
  }
  const question = found.data as unknown as Question;
  if (question.status === "open" && readOnly) {
    return <UnansweredQuestion question={question} />;
  }
  if (question.status === "open") {
    // The page loads again by itself when the answer is saved.
    return (
      <OpenQuestion
        question={question}
        snapshot={snapshot}
        onReload={() => {}}
      />
    );
  }
  if (question.removal) {
    return (
      <div
        id={recordAnchor(question.id)}
        className="at-subtle border p-4 text-xs"
      >
        <div className="font-semibold">{question.title}</div>
        <RemovedWith removal={question.removal} />
      </div>
    );
  }
  const { selectedOptionIds = [], freeText = "" } = question.answer ?? {};
  const chosen = question.options
    .filter((o) => selectedOptionIds.includes(o.id))
    .map((o) => o.label);
  return (
    <div
      id={recordAnchor(question.id)}
      className="at-subtle border p-4 text-xs"
    >
      <div className="font-semibold">{question.title}</div>
      <p className="mt-1">
        {subjectOf(question.answer?.by)} answered:{" "}
        {[...chosen, freeText].filter(Boolean).join(". ")}
      </p>
    </div>
  );
}

export function PhaseQuestionsBlock({
  page,
  snapshot,
  onReload,
}: BlockRenderProps) {
  const openQs = openQuestionsOn(page, snapshot);
  if (openQs.length === 0) return null;

  return (
    <div className="space-y-3" data-atelier-component="phase-questions-block">
      <h3 className="at-text-muted font-mono text-xs font-bold tracking-wider uppercase">
        Open questions ({openQs.length})
      </h3>
      <QuestionCardList
        questions={openQs}
        snapshot={snapshot}
        onReload={onReload}
      />
    </div>
  );
}

export const questionsView: SidebarViewSpec = {
  id: "questions",
  label: "Questions",
  collection: "questions",
  order: 60,
  phaseBadgeCount: (phase, snap) => {
    const resting = restingIn(snap).questions;
    const count = (snap.records.questions ?? []).filter((r) => {
      const q = r.data as unknown as Question;
      return q.phase === phase && q.status === "open" && !resting.has(q.id);
    }).length;
    return count > 0 ? count : null;
  },
  render: ({ records, snapshot, onReload }) => {
    const all = records.map((r) => r.data as unknown as Question);
    const resting = restingIn(snapshot).questions;
    const unanswered = all.filter((q) => q.status === "open");
    const open = unanswered.filter((q) => !resting.has(q.id));
    const archived = unanswered.filter((q) => resting.has(q.id));
    // A removed one is only here for what still points to it.
    const answered = all.filter((q) => q.status !== "open");
    return (
      <div className="mx-auto max-w-4xl space-y-3 pb-8">
        <h2 className="text-base font-bold">Open questions ({open.length})</h2>
        <QuestionCardList
          questions={open}
          snapshot={snapshot}
          onReload={onReload}
        />
        {archived.length > 0 && (
          <>
            <h3 className="pt-4 text-sm font-bold">
              Open in an iteration ({archived.length})
            </h3>
            <p className="at-text-muted text-xs">
              These belong to what was archived, so nothing waits for them.
            </p>
            <QuestionCardList
              questions={archived}
              snapshot={snapshot}
              onReload={onReload}
            />
          </>
        )}
        {answered.length > 0 && (
          <h3 className="pt-4 text-sm font-bold">
            Answered or removed ({answered.length})
          </h3>
        )}
        {answered.map((q) => (
          <div
            key={q.id}
            id={recordAnchor(q.id)}
            className="at-surface border p-4 text-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold">
                <MarkdownViewer content={q.title} inline />
              </span>
              <div className="flex items-center gap-1.5">
                <span
                  className="border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase"
                  style={
                    q.status === "open"
                      ? {
                          backgroundColor: "var(--warn-subtle)",
                          borderColor: "var(--warn-border)",
                          color: "var(--warn-text)",
                        }
                      : {
                          backgroundColor: "var(--positive-subtle)",
                          borderColor: "var(--positive-border)",
                          color: "var(--positive-text)",
                        }
                  }
                >
                  {q.status} · {q.phase}
                </span>
                {q.reversalCost === "one-way" && (
                  <span
                    className="border px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase"
                    style={{
                      backgroundColor: "var(--danger-subtle)",
                      borderColor: "var(--danger-border)",
                      color: "var(--danger-text)",
                    }}
                  >
                    One-way door
                  </span>
                )}
              </div>
            </div>
            {q.prompt && (
              <div className="mt-1">
                <RecordText text={q.prompt} size="detail" />
              </div>
            )}
            {q.removal && <RemovedWith removal={q.removal} />}
            {q.answer && (
              <p className="mt-2 font-medium">
                Answer:{" "}
                {q.options
                  .filter((o) => q.answer?.selectedOptionIds.includes(o.id))
                  .map((o) => o.label)
                  .join(", ")}{" "}
                {q.answer.freeText && (
                  <MarkdownViewer content={q.answer.freeText} inline />
                )}
              </p>
            )}
            <SavedBy
              className="mt-1"
              names={{ Asked: q.askedBy, Answered: q.answer?.by }}
            />
          </div>
        ))}
      </div>
    );
  },
};
