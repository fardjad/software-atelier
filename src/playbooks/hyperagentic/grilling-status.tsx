/** The dialog that starts a grilling, and what a page says about its last one. */
import { Flame } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import {
  AgentChoice,
  AwaitedRecordLink,
  type ClientSnapshot,
  emitSignal,
  extensionApiUrl,
  isStaticReadOnlyMode,
  type PlaybookPageStatusProps,
} from "../../client.ts";
import {
  type PageDocument,
  type PhaseId,
  recordArtifactId,
} from "../../model/index.ts";
import {
  DEFAULT_ROUNDS,
  grillingIdOf,
  grillingOf,
  nextRole,
  openQuestions,
} from "./grilling-state.ts";
import type { Grilling } from "./schemas.ts";

const PLAYBOOK_ID = "hyperagentic-software";

/** Returns what went wrong, or null. */
async function post(path: string, body: object = {}): Promise<string | null> {
  try {
    const res = await fetch(extensionApiUrl(PLAYBOOK_ID, path), {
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
        ? "The last grilling of this plan stopped before everything was clear."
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
  readonly page: PageDocument;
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
            Repeat until nothing is found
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
              ? "It ends when an agent that has not seen the page before finds nothing."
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
          auto={{ capability: "reason" }}
        />
        {repeat && (
          <AgentChoice
            label="Checks with fresh eyes"
            snapshot={snapshot}
            value={freshAgent}
            onChange={setFreshAgent}
            auto={{ capability: "review" }}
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
        mode: "single",
        signalTarget: "workspace",
        items: [
          {
            action: "grill",
            phase,
            target: { kind: "page", id: phase, label },
            message: `Grill the "${label}" phase to surface hidden assumptions, contradictions, gaps, and edge cases.`,
            ...(agent ? { agent } : {}),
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

const count = (n: number, what: string) => `${n} ${what}${n === 1 ? "" : "s"}`;

/** One sentence about the state of a grilling. */
function describe(grilling: Grilling, open: number): string {
  const { status, reason, rounds, maxRounds, repeat, finishedAt } = grilling;
  const done = count(rounds.length, "round");
  if (status === "running") {
    if (open > 0) {
      return `Being grilled. Round ${rounds.length} waits for ${count(open, "answer")}.`;
    }
    const next = `Round ${rounds.length + 1}${repeat ? ` of at most ${maxRounds}` : ""}`;
    return nextRole(grilling) === "fresh"
      ? `Being grilled. ${next}: an agent checks the page with fresh eyes.`
      : `Being grilled. ${next}: an agent looks for open points.`;
  }
  const on = new Date(finishedAt ?? "").toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
  });
  if (status === "clear") return `Grilled on ${on}, ${done}, nothing open.`;
  // What an interview finds, it corrects or asks. A fresh agent only reports.
  const last = rounds.at(-1);
  const points = open + (last?.by === "fresh" ? last.found.length : 0);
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
          {grilling ? describe(grilling, open.length) : "Not grilled yet."}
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
            {grilling.rounds.map((round) => (
              <li key={round.at}>
                {round.by === "fresh" ? "Fresh check: " : ""}
                {round.summary}
                {round.found.length > 0 && (
                  <ul className="at-text-support mt-1 list-disc space-y-1 pl-4">
                    {round.found.map((f) => (
                      <li key={f}>{f}</li>
                    ))}
                  </ul>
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
