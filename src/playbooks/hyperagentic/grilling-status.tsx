/** The dialog that starts a grilling, and what a page says about its last one. */
import { Flame } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import {
  AgentChoice,
  AwaitedRecordLink,
  type ClientSnapshot,
  contributorUrl,
  emitSignal,
  isStaticReadOnlyMode,
  MarkdownViewer,
  type PlaybookPageStatusProps,
} from "../../client.ts";
import {
  type Page,
  type PhaseId,
  recordArtifactId,
} from "../../model/index.ts";
import {
  count,
  DEFAULT_ROUNDS,
  grillingIdOf,
  grillingOf,
  nextPart,
  nextScope,
  openPoints,
  openQuestions,
  pointsAnchor,
} from "./grilling-state.ts";
import { PLAYBOOK_ID } from "./id.ts";
import type { Grilling } from "./schemas.ts";

const PLAYBOOK = { playbook: PLAYBOOK_ID };

/** Returns what went wrong, or null. */
async function post(path: string, body: object = {}): Promise<string | null> {
  try {
    const res = await fetch(contributorUrl(PLAYBOOK, path), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (res.ok) return null;
    const { error } = (await res.json()) as { readonly error?: string };
    return error ?? "This did not work.";
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

const isChanged = (snapshot: ClientSnapshot, page: string): boolean =>
  snapshot.drift.nodes.some(
    (n) =>
      n.id === recordArtifactId("grillings", grillingIdOf(page)) && n.drifted,
  );

function stoppedHow(grilling: Grilling, snapshot: ClientSnapshot): string {
  const points = openPoints(grilling, snapshot.records);
  if (points > 0) return `stopped with ${count(points, "open point")}`;
  return grilling.reason === "limit"
    ? "reached its limit, and nobody checked its last corrections"
    : "ended without a check with fresh eyes";
}

/** What the user should know before they execute a plan. Null if its last grilling still counts. */
export function planGrillingNotice(
  snapshot: ClientSnapshot,
  page: string,
): string | null {
  const grilling = grillingOf(snapshot.records, page);
  const why = !grilling
    ? "Nobody grilled this plan yet."
    : grilling.status === "running"
      ? "This plan is still being grilled."
      : grilling.status === "stopped"
        ? `The last grilling of this plan ${stoppedHow(grilling, snapshot)}.`
        : isChanged(snapshot, page)
          ? "This plan changed since it was grilled."
          : null;
  return why && `${why} You can still execute it.`;
}

function useCloseOnEscape(onClose: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
}

export function GrillDialog({
  page,
  snapshot,
  onClose,
  onStarted,
}: {
  readonly page: Page;
  readonly snapshot: ClientSnapshot;
  readonly onClose: () => void;
  readonly onStarted: () => void;
}) {
  const [repeat, setRepeat] = useState(true);
  const [maxRounds, setMaxRounds] = useState(DEFAULT_ROUNDS);
  const [note, setNote] = useState("");
  const [agent, setAgent] = useState("");
  const [freshAgent, setFreshAgent] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useCloseOnEscape(onClose);

  const start = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const failed = await post("grillings", {
      page: page.slug,
      repeat,
      maxRounds,
      note,
      ...(agent ? { agent } : {}),
      ...(repeat && freshAgent ? { freshAgent } : {}),
    });
    setBusy(false);
    setError(failed);
    if (failed) return;
    onStarted();
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Grill "${page.title}"`}
      data-atelier-component="grill-dialog"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
    >
      <form
        onSubmit={(e) => void start(e)}
        className="at-surface w-full max-w-md space-y-4 border p-5 text-xs"
      >
        <div>
          <h3 className="text-sm font-bold">Grill "{page.title}"</h3>
          <p className="at-text-support mt-1.5 leading-relaxed">
            An agent looks for contradictions, gaps, and wrong assumptions. It
            corrects what is clearly wrong, and asks you about real choices.
          </p>
        </div>
        <div>
          <label className="flex items-center gap-2 font-semibold">
            <input
              type="checkbox"
              checked={repeat}
              onChange={(e) => setRepeat(e.target.checked)}
            />
            Repeat until nothing important is found
          </label>
          {repeat && (
            <label className="mt-2 ml-5 flex items-center gap-1.5">
              At most
              <input
                type="number"
                min={1}
                max={20}
                required
                value={Number.isNaN(maxRounds) ? "" : maxRounds}
                onChange={(e) => setMaxRounds(e.target.valueAsNumber)}
                className="at-input w-16 px-1.5 py-1"
              />
              rounds
            </label>
          )}
          <p className="at-text-muted mt-2 ml-5 leading-relaxed">
            {repeat
              ? "It ends when an agent that has not seen the page before finds nothing important. After the last round, one more check looks at what was corrected."
              : "One round, without a check at the end."}
          </p>
        </div>
        <label className="block">
          <span className="at-text-support">What to look at (optional)</span>
          <textarea
            rows={2}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="For example: only the upgrade steps"
            className="at-input mt-1 w-full p-2"
          />
        </label>
        <AgentChoice
          label="Asks and corrects"
          snapshot={snapshot}
          value={agent}
          onChange={setAgent}
          auto={{ role: "architect" }}
        />
        {repeat && (
          <AgentChoice
            label="Checks with fresh eyes"
            snapshot={snapshot}
            value={freshAgent}
            onChange={setFreshAgent}
            auto={{ role: "reviewer" }}
          />
        )}
        {error && (
          <p role="alert" style={{ color: "var(--danger-text)" }}>
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="at-btn-secondary px-3 py-1.5 font-semibold"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy}
            className="at-btn-primary px-3 py-1.5 font-semibold"
          >
            Grill
          </button>
        </div>
      </form>
    </div>
  );
}

/** Asks who grills a phase. This is a single task, without rounds. */
export function GrillPhaseDialog({
  phase,
  label,
  snapshot,
  onClose,
  onStarted,
}: {
  readonly phase: PhaseId;
  readonly label: string;
  readonly snapshot: ClientSnapshot;
  readonly onClose: () => void;
  readonly onStarted: () => void;
}) {
  const [agent, setAgent] = useState("");
  const [error, setError] = useState<string | null>(null);
  useCloseOnEscape(onClose);
  const start = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await emitSignal({
        signalTarget: "workspace",
        tasks: [
          {
            action: "grill",
            phase,
            target: { kind: "page", id: phase, label },
            message: `Grill the "${label}" phase to surface hidden assumptions, contradictions, gaps, and edge cases.`,
            ...(agent ? { chosenAgent: agent } : {}),
            metadata: { scope: "phase", phase },
          },
        ],
      });
    } catch (err) {
      return setError(err instanceof Error ? err.message : String(err));
    }
    onStarted();
    onClose();
  };
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Grill "${label}"`}
      data-atelier-component="grill-phase-dialog"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
    >
      <form
        onSubmit={(e) => void start(e)}
        className="at-surface w-full max-w-md space-y-4 border p-5 text-xs"
      >
        <div>
          <h3 className="text-sm font-bold">Grill "{label}"</h3>
          <p className="at-text-support mt-1.5 leading-relaxed">
            An agent looks through all pages of this phase once, and asks you
            about what is open.
          </p>
        </div>
        <AgentChoice
          snapshot={snapshot}
          value={agent}
          onChange={setAgent}
          auto={{ action: "grill" }}
        />
        {error && (
          <p role="alert" style={{ color: "var(--danger-text)" }}>
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="at-btn-secondary px-3 py-1.5 font-semibold"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="at-btn-primary px-3 py-1.5 font-semibold"
          >
            Grill
          </button>
        </div>
      </form>
    </div>
  );
}

/** One sentence about the state of a grilling. */
function describe(grilling: Grilling, open: number, points: number): string {
  const { status, reason, rounds, maxRounds, repeat, finishedAt } = grilling;
  const done = count(rounds.length, "round");
  if (status === "running") {
    if (open > 0) {
      return `Being grilled. Round ${rounds.length} waits for ${count(open, "answer")}.`;
    }
    const scope = nextScope(grilling);
    if (scope === "minor-points") {
      return "Being grilled. Only small points are left, and an agent corrects them.";
    }
    if (scope === "corrections") {
      return "Being grilled. Last check: an agent looks at the corrections with fresh eyes.";
    }
    const limit =
      repeat && rounds.length < maxRounds ? ` of at most ${maxRounds}` : "";
    const next = `Round ${rounds.length + 1}${limit}`;
    return nextPart(grilling) === "fresh"
      ? `Being grilled. ${next}: an agent checks the page with fresh eyes.`
      : `Being grilled. ${next}: an agent looks for open points.`;
  }
  const on = new Date(finishedAt ?? "").toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
  });
  if (status === "clear") return `Grilled on ${on}, ${done}, nothing open.`;
  const left =
    points > 0
      ? `${count(points, "point")} open`
      : "without a last check by a fresh agent";
  if (reason === "one-round") return `Grilled on ${on} for one round, ${left}.`;
  if (reason === "limit") return `Stopped after ${done}, ${left}.`;
  if (reason === "agent") {
    return `Stopped on ${on} after ${done}, because an agent did not finish its round.`;
  }
  return `You stopped this grilling on ${on} after ${done}.`;
}

export function GrillingStatus({
  page,
  snapshot,
  onOpenView,
  onReload,
}: PlaybookPageStatusProps) {
  const [dialogOpen, setDialogOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const grilling = grillingOf(snapshot.records, page.slug);
  const readOnly = isStaticReadOnlyMode();
  if (!grilling && readOnly) return null;
  const running = grilling?.status === "running";
  const open = grilling ? openQuestions(grilling, snapshot.records) : [];

  return (
    <div
      className="at-subtle at-border-subtle mb-4 border px-3 py-2 text-xs"
      data-atelier-component="grilling-status"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="at-text-support" role="status">
          {grilling
            ? describe(
                grilling,
                open.length,
                openPoints(grilling, snapshot.records),
              )
            : "Not grilled yet."}
          {grilling && !running && isChanged(snapshot, page.slug)
            ? " The text changed since then."
            : ""}
        </p>
        {!readOnly && (
          <button
            type="button"
            onClick={async () => {
              if (!running) return setDialogOpen(true);
              setError(
                await post(`grillings/${encodeURIComponent(page.slug)}/stop`),
              );
              onReload();
            }}
            className="at-btn-secondary inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold"
          >
            {!running && <Flame className="h-3 w-3 text-orange-500" />}
            {running ? "Stop" : grilling ? "Grill again" : "Grill"}
          </button>
        )}
      </div>
      {error && (
        <p role="alert" style={{ color: "var(--danger-text)" }}>
          {error}
        </p>
      )}
      {open.map((id) => (
        <p key={id} className="mt-1">
          <AwaitedRecordLink
            snapshot={snapshot}
            waitsFor={{ collection: "questions", id }}
            onOpen={onOpenView}
          />
        </p>
      ))}
      {grilling && grilling.rounds.length > 0 && (
        <details className="mt-1.5">
          <summary className="at-text-muted cursor-pointer">
            What the rounds found
          </summary>
          <ol className="mt-1.5 list-decimal space-y-2 pl-5">
            {grilling.rounds.map((round, i) => (
              <li
                key={round.at}
                {...(i === grilling.rounds.length - 1
                  ? { id: pointsAnchor(page.slug) }
                  : {})}
              >
                {round.by === "fresh" ? "Fresh check: " : ""}
                <MarkdownViewer content={round.summary} inline />
                {round.found.length > 0 && (
                  <ul className="at-text-support mt-1 list-disc space-y-1 pl-4">
                    {round.found.map((f) => (
                      <li key={f}>
                        <MarkdownViewer content={f} inline />
                      </li>
                    ))}
                  </ul>
                )}
                {round.minor && round.minor.length > 0 && (
                  <>
                    <p className="at-text-muted mt-1">Small points:</p>
                    <ul className="at-text-support mt-1 list-disc space-y-1 pl-4">
                      {round.minor.map((m) => (
                        <li key={m}>
                          <MarkdownViewer content={m} inline />
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </li>
            ))}
          </ol>
        </details>
      )}
      {dialogOpen && (
        <GrillDialog
          page={page}
          snapshot={snapshot}
          onClose={() => setDialogOpen(false)}
          onStarted={onReload}
        />
      )}
    </div>
  );
}
