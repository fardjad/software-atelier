/** The dialog that starts a grilling, and the box that says on a page what came of its last one. */
import {
  CircleCheck,
  CircleHelp,
  Flame,
  LoaderCircle,
  type LucideIcon,
  OctagonAlert,
  Square,
} from "lucide-react";
import {
  type FormEvent,
  Fragment,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  AgentChoice,
  type ClientSnapshot,
  contributorUrl,
  emitSignal,
  InitiativeLink,
  MarkdownViewer,
  mayDo,
  type PlaybookPageStatusProps,
  SavedBy,
  sectionElementId,
} from "../../../../../client.ts";
import {
  type Page,
  type PhaseId,
  recordAnchor,
  recordArtifactId,
} from "../../../../../model/index.ts";
import {
  iterationOfPlanPage,
  stepAnchor,
} from "../../../model/chains/index.ts";
import {
  allOpenQuestions,
  changesOf,
  count,
  DEFAULT_ROUNDS,
  GRILLING_MARK,
  type Grilling,
  type GrillingChanges,
  grillingIdOf,
  grillingOf,
  markedByGrilling,
  nextPart,
  nextScope,
  openPoints,
  openQuestions,
  pointsAnchor,
  sectionsOf,
} from "../../../model/grilling/index.ts";
import {
  actionableStepsOf,
  type ExecutablePlan,
  openStepTasks,
  PLAN,
} from "../../../model/plans/index.ts";
import { PLAYBOOK } from "../shared/contributor.ts";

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

/** The marks on the sections of a page that a grilling changed. A plan marks its steps instead. */
export function grillingSectionMarks(
  page: Page,
  snapshot: ClientSnapshot,
): Readonly<Record<string, string>> {
  const grilling = grillingOf(snapshot.records, page.slug);
  if (grilling?.dependsOn.includes(PLAN)) return {};
  const marked = markedByGrilling(grilling);
  return Object.fromEntries(
    sectionsOf(page.body)
      .filter(({ id }) => marked.has(id))
      .map(({ line }) => [sectionElementId(page, line), GRILLING_MARK]),
  );
}

const dayOf = (at: string | undefined): string =>
  new Date(at ?? "").toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
  });

interface Look {
  readonly state: "running" | "waiting" | "stopped" | "passed";
  readonly label: string;
  /** Such as the round, after the label. */
  readonly detail: string;
  readonly Icon: LucideIcon;
  /** The name of the colors, such as `accent` for `--accent-text`. */
  readonly tone: "accent" | "warn" | "danger" | "positive";
}

function lookOf(grilling: Grilling, open: number, points: number): Look {
  const { status, reason, rounds, maxRounds, repeat, finishedAt } = grilling;
  if (status === "running") {
    const round = open > 0 ? rounds.length : rounds.length + 1;
    const scope = open > 0 ? "page" : nextScope(grilling);
    const detail = !repeat
      ? "one round"
      : scope === "minor-points"
        ? "small points"
        : scope === "corrections" || round > maxRounds
          ? "last check"
          : `round ${round} of at most ${maxRounds}`;
    return open > 0
      ? {
          state: "waiting",
          label: "Waiting for your answer",
          detail,
          Icon: CircleHelp,
          tone: "warn",
        }
      : {
          state: "running",
          label: "Being grilled",
          detail,
          Icon: LoaderCircle,
          tone: "accent",
        };
  }
  const after = `after ${count(rounds.length, "round")}`;
  const on = `on ${dayOf(finishedAt)}`;
  if (status === "clear") {
    return {
      state: "passed",
      label: "Passed",
      detail: `${after}, ${on}`,
      Icon: CircleCheck,
      tone: "positive",
    };
  }
  const how =
    reason === "user"
      ? `by you ${after}`
      : reason === "agent"
        ? `${after}, because an agent did not finish its round`
        : reason === "one-round"
          ? `after one round${points > 0 ? "" : ", without a check with fresh eyes"}`
          : `at its limit ${after}${points > 0 ? "" : ", and nobody checked the last corrections"}`;
  return {
    state: "stopped",
    label:
      points > 0 ? `Stopped with ${count(points, "open point")}` : "Stopped",
    detail: `${how}, ${on}`,
    Icon: OctagonAlert,
    tone: "danger",
  };
}

const joined = (items: readonly ReactNode[]): ReactNode =>
  items.map((item, i) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: the list is drawn as a whole
    <Fragment key={i}>
      {i === 0
        ? ""
        : i < items.length - 1
          ? ", "
          : items.length > 2
            ? ", and "
            : " and "}
      {item}
    </Fragment>
  ));

const LINK = "font-semibold underline underline-offset-2";
const linkColor = { color: "var(--accent-text)" };

function PageLink({
  path,
  children,
}: {
  readonly path: string;
  readonly children: ReactNode;
}) {
  return (
    <span style={linkColor}>
      <InitiativeLink path={path} className={LINK}>
        {children}
      </InitiativeLink>
    </span>
  );
}

const planOf = (snapshot: ClientSnapshot): ExecutablePlan | undefined =>
  snapshot.records.plan?.find((r) => r.id === "default")?.data as unknown as
    | ExecutablePlan
    | undefined;

/** Steps by their number, which is looked up from the id, because it can change. */
function stepChanges(
  changes: GrillingChanges,
  page: Page,
  snapshot: ClientSnapshot,
): readonly ReactNode[] {
  const plan = planOf(snapshot);
  const steps = plan?.steps ?? [];
  const numberOf = (id: string) => steps.findIndex((s) => s.id === id) + 1;
  const stepLink = (id: string) => {
    const number = numberOf(id);
    if (number) {
      return (
        <PageLink key={id} path={`/pages/${page.slug}#${stepAnchor(id)}`}>
          {number}
          <span className="sr-only">: {steps[number - 1]?.title}</span>
        </PageLink>
      );
    }
    const archived = plan?.archivedSteps?.find((s) => s.id === id);
    return archived ? `“${archived.title}” (archived)` : `“${id}” (gone)`;
  };
  /** Sorted by number. Steps that have none come last. */
  const list = (word: string, ids: readonly string[]) => {
    if (ids.length === 0) return null;
    const sorted = [...ids].sort(
      (a, b) => (numberOf(a) || Infinity) - (numberOf(b) || Infinity),
    );
    return (
      <>
        {word}
        {ids.length === 1 ? "step " : "steps "}
        {joined(sorted.map(stepLink))}
      </>
    );
  };
  const other = [
    changes.plan ? "other parts of the plan, such as its checks" : "",
    changes.text ? "the text of the page" : "",
  ].filter(Boolean);
  return [
    list("", changes.changed),
    list("added ", changes.added),
    changes.removed.length > 0 && (
      <>removed {joined(changes.removed.map((r) => `“${r.title ?? r.id}”`))}</>
    ),
    list("new order of ", changes.moved),
    other.length > 0 && <>also {joined(other)}</>,
  ].filter(Boolean);
}

/** A section by its heading, without the signs that format it. */
function sectionName(id: string): string {
  const [heading = "", nth] = id.split("\n");
  const name = heading
    ? `“${heading.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[`*]/g, "")}”`
    : "the text before the first heading";
  return nth ? `${name} (${nth})` : name;
}

function sectionChanges(
  changes: GrillingChanges,
  page: Page,
): readonly ReactNode[] {
  const sections = new Map(sectionsOf(page.body).map((s) => [s.id, s.line]));
  const link = (id: string) => {
    const line = sections.get(id);
    return line === undefined ? (
      `${sectionName(id)} (gone)`
    ) : (
      <PageLink
        key={id}
        path={`/pages/${page.slug}#${sectionElementId(page, line)}`}
      >
        {sectionName(id)}
      </PageLink>
    );
  };
  const list = (word: string, ids: readonly string[]) =>
    ids.length > 0 && (
      <>
        {word}
        {joined(ids.map(link))}
      </>
    );
  return [
    list("", changes.changed),
    list("added ", changes.added),
    changes.removed.length > 0 && (
      <>removed {joined(changes.removed.map((r) => sectionName(r.id)))}</>
    ),
  ].filter(Boolean);
}

function Part({
  name,
  children,
}: {
  readonly name: string;
  readonly children: ReactNode;
}) {
  return (
    <div className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-2">
      <dt className="font-semibold">{name}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  );
}

/** What the rounds found, folded below one sentence about it. */
function Found({ grilling }: { readonly grilling: Grilling }) {
  const { rounds, status, page } = grilling;
  const points = new Set(
    rounds.flatMap((r) => [...r.found, ...(r.minor ?? [])]),
  ).size;
  // A fresh agent only reports, so nobody corrected what the last one found.
  const last = rounds.at(-1);
  const left =
    last?.by === "fresh" ? last.found.length + (last.minor?.length ?? 0) : 0;
  const missing = status === "running" ? "corrected yet" : "corrected";
  const corrected =
    left === 0
      ? points === 1
        ? "corrected"
        : "all corrected"
      : left < points
        ? `${left} not ${missing}`
        : `not ${missing}`;
  return (
    <details data-atelier-component="grilling-found">
      <summary className="cursor-pointer">
        {points === 0 ? "Nothing." : `${count(points, "point")}, ${corrected}.`}{" "}
        <span className="underline underline-offset-2" style={linkColor}>
          {points === 0 ? "Show the rounds" : "Show them"}
        </span>
      </summary>
      <ol className="mt-1.5 list-decimal space-y-2 pl-5">
        {rounds.map((round, i) => (
          <li
            key={round.at}
            {...(i === rounds.length - 1 ? { id: pointsAnchor(page) } : {})}
          >
            {round.by === "fresh" ? "Fresh check: " : ""}
            <MarkdownViewer content={round.summary} inline />
            <SavedBy names={{ Done: round.actor }} />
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
  );
}

/** One link on each line, because a title ends with its own punctuation. */
function Answer({
  ids,
  snapshot,
}: {
  readonly ids: readonly string[];
  readonly snapshot: ClientSnapshot;
}) {
  return (
    <>
      <p>Answer:</p>
      <ul className="list-disc pl-4">
        {ids.map((id) => (
          <li key={id}>
            <PageLink path={`/views/questions#${recordAnchor(id)}`}>
              {String(
                snapshot.records.questions?.find((r) => r.id === id)?.data
                  .title ?? id,
              )}
            </PageLink>
          </li>
        ))}
      </ul>
    </>
  );
}

/** Moves to the button of the plan, so that there is only one Execute on the page. */
function goToExecute() {
  const button = document.querySelector<HTMLButtonElement>(
    '[data-atelier-component="execute-plan-btn"]',
  );
  button?.focus({ preventScroll: true });
  button?.scrollIntoView({ behavior: "smooth", block: "center" });
}

export function GrillingStatus({
  page,
  snapshot,
  onReload,
}: PlaybookPageStatusProps) {
  const [dialogOpen, setDialogOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const statusRef = useRef<HTMLParagraphElement>(null);
  const grilling = grillingOf(snapshot.records, page.slug);
  // A plan that is over cannot change any more, and the current one is another plan.
  const isOver = iterationOfPlanPage(page, snapshot.iterations) !== undefined;
  const canSend = mayDo("send-work") && !isOver;
  if (!grilling && !canSend) return null;

  const running = grilling?.status === "running";
  const isPlan = !isOver && (grilling?.dependsOn.includes(PLAN) ?? false);
  const what = isPlan ? "plan" : "page";
  const open = grilling ? openQuestions(grilling, snapshot.records) : [];
  const unanswered = grilling
    ? allOpenQuestions(grilling, snapshot.records)
    : [];
  const look = grilling
    ? lookOf(grilling, open.length, openPoints(grilling, snapshot.records))
    : null;
  const changes = grilling && changesOf(grilling);
  const changed = !changes
    ? []
    : isPlan
      ? stepChanges(changes, page, snapshot)
      : sectionChanges(changes, page);
  const plan = planOf(snapshot);
  const canExecute =
    canSend &&
    isPlan &&
    plan !== undefined &&
    actionableStepsOf(
      plan,
      openStepTasks(snapshot.signals, snapshot.initiative.id),
    ).length > 0;

  const stop = async () => {
    setError(await post(`grillings/${encodeURIComponent(page.slug)}/stop`));
    onReload();
    // The button goes away, so the keyboard would lose its place.
    statusRef.current?.focus();
  };

  const grillAgain = canSend && (
    <button
      type="button"
      onClick={() => setDialogOpen(true)}
      className="at-btn-secondary inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold"
    >
      <Flame aria-hidden className="h-3 w-3 text-orange-500" />
      {grilling ? "Grill again" : "Grill"}
    </button>
  );

  const next = (): ReactNode => {
    if (!grilling) return null;
    if (running && open.length > 0) {
      return (
        <>
          <Answer ids={open} snapshot={snapshot} />
          <p>An agent then checks the {what} again.</p>
        </>
      );
    }
    const before = unanswered.length > 0 && (
      <Answer ids={unanswered} snapshot={snapshot} />
    );
    if (running) {
      const scope = nextScope(grilling);
      const does =
        scope === "minor-points"
          ? "corrects the small points"
          : scope === "corrections"
            ? "looks at the last corrections with fresh eyes"
            : nextPart(grilling) === "fresh"
              ? `checks the ${what} with fresh eyes`
              : "looks for open points";
      return (
        <>
          <p>Nothing to do. An agent {does}.</p>
          {before}
        </>
      );
    }
    const passed = grilling.status === "clear";
    const advice = canExecute
      ? passed
        ? "Execute the plan."
        : "Grill again, or execute the plan anyway."
      : passed && unanswered.length === 0
        ? "Nothing is open."
        : null;
    if (!before && !advice && !canSend) return null;
    return (
      <>
        {before}
        {advice && <p>{advice}</p>}
        {canSend && (
          <div className="mt-1 flex flex-wrap items-center gap-2">
            {canExecute && (
              <button
                type="button"
                onClick={goToExecute}
                data-atelier-component="grilling-go-to-execute"
                className={`${passed ? "at-btn-primary" : "at-btn-secondary"} px-2 py-1 text-[11px] font-semibold`}
              >
                Go to Execute
              </button>
            )}
            {grillAgain}
          </div>
        )}
      </>
    );
  };
  const nextContent = next();

  return (
    <section
      aria-label="Grilling"
      data-atelier-component="grilling-status"
      data-state={look?.state ?? "none"}
      className={`mb-4 border px-3 py-2 text-xs ${look ? "border-l-4" : "at-subtle at-border-subtle"}`}
      style={
        look
          ? {
              backgroundColor: `var(--${look.tone}-subtle)`,
              borderColor: `var(--${look.tone}-${look.tone === "accent" ? "bg" : "border"})`,
            }
          : undefined
      }
    >
      <div className="flex flex-wrap items-center gap-2">
        {look && (
          <look.Icon
            aria-hidden
            className={`h-4 w-4 shrink-0 ${look.state === "running" ? "motion-safe:animate-spin" : ""}`}
            style={{ color: `var(--${look.tone}-text)` }}
          />
        )}
        {/* It stays in place in every state, so that a screen reader hears when it changes. */}
        <p
          ref={statusRef}
          tabIndex={-1}
          role="status"
          className="min-w-0 flex-1"
        >
          {look ? (
            <>
              <strong
                className="text-sm"
                style={{ color: `var(--${look.tone}-text)` }}
              >
                {look.label}
              </strong>
              {` · ${look.detail}`}
              {!running && isChanged(snapshot, page.slug) && (
                <span className="block font-semibold">
                  The {isPlan ? "plan" : "text"} changed since then.
                </span>
              )}
            </>
          ) : (
            <span className="at-text-support">Not grilled yet.</span>
          )}
        </p>
        {!grilling && grillAgain}
        {running && mayDo("write") && (
          <button
            type="button"
            onClick={() => void stop()}
            className="at-btn-secondary inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold"
          >
            <Square aria-hidden className="h-3 w-3" />
            Stop
          </button>
        )}
      </div>
      {error && (
        <p role="alert" style={{ color: "var(--danger-text)" }}>
          {error}
        </p>
      )}
      {grilling && (
        <SavedBy className="mt-1" names={{ Started: grilling.startedBy }} />
      )}
      {grilling && (
        <dl className="mt-2 space-y-1.5">
          {grilling.rounds.length > 0 && (
            <Part name="Found">
              <Found grilling={grilling} />
            </Part>
          )}
          {changed.length > 0 && (
            <Part name="Changed">
              {changed.map((line, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: the list is drawn as a whole
                <p key={i}>{line}</p>
              ))}
            </Part>
          )}
          {nextContent && <Part name="Next">{nextContent}</Part>}
        </dl>
      )}
      {dialogOpen && (
        <GrillDialog
          page={page}
          snapshot={snapshot}
          onClose={() => setDialogOpen(false)}
          onStarted={onReload}
        />
      )}
    </section>
  );
}
