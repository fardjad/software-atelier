import { AlertTriangle, ChevronDown, ChevronRight } from "lucide-react";
import { Fragment, useState } from "react";
import {
  type BlockRenderProps,
  type ClientSnapshot,
  contributorUrl,
  InitiativeLink,
  MarkdownViewer,
  mayDo,
  reconcileArtifacts,
  SavedBy,
  type SidebarViewRenderProps,
  type SidebarViewSpec,
  scrollToAnchor,
  subjectOf,
  WithAgentChoice,
} from "../../../../../client.ts";
import {
  isRecordedLink,
  type Page,
  pageArtifactId,
  recordAnchor,
  recordArtifactId,
} from "../../../../../model/index.ts";
import {
  type Approval,
  checkNeededFor,
  correctionOrigin,
  type Decision,
  type DecisionCheck,
  decisionOrigin,
  doubtAbout,
  groupByTopic,
  hasOpenTask,
  isOver,
  pagesWithEarlierVersion,
  topicOf,
} from "../../../model/decisions/index.ts";
import { CollectionLinkStrip } from "../shared/collection-link-strip.tsx";
import { PLAYBOOK } from "../shared/contributor.ts";
import { DecisionProblems } from "./decision-problems.tsx";
import { RemovedWith } from "./removed-with.tsx";

/** Says how a decision was approved, and whether Atelier could check that. */
function DecisionApproval({
  approval,
  action = "approved",
}: {
  readonly approval: Approval;
  readonly action?: "approved" | "replaced" | "no-work";
}) {
  const reported = doubtAbout(approval);
  const what = {
    approved: approval.kind === "button" ? "accepted this" : "approved this",
    replaced: "replaced this",
    "no-work": "decided against work",
  }[action];
  const who = subjectOf(approval.by);
  const label = {
    comment: `${who} ${what} in a comment`,
    question: `${who} ${what} by answering a question`,
    message: `${who} ${what} in a message`,
    quote: `${who} ${what} in a message`,
    button: `${who} ${what} in the browser`,
  }[approval.kind];
  return (
    <div
      data-atelier-component="decision-approval"
      className="at-text-muted mt-2 border-l-2 pl-2 text-[11px]"
      style={{
        borderColor: reported ? "var(--warn-border)" : "var(--positive-text)",
      }}
    >
      <span>
        {label}
        {approval.at ? ` on ${approval.at.slice(0, 10)}` : ""}
        {approval.quote ? ": " : "."}
      </span>
      {approval.quote && <q>{approval.quote}</q>}
      {approval.kind === "message" && approval.id && (
        <InitiativeLink
          className="ml-1 underline"
          path={`/agents/tasks/${encodeURIComponent(approval.id.split(".")[0] ?? "")}`}
        >
          Show the message
        </InitiativeLink>
      )}
      {reported && (
        <span className="block" style={{ color: "var(--warn-text)" }}>
          {reported}
        </span>
      )}
      {approval.confirmedAt && approval.kind !== "button" && (
        <span className="block" style={{ color: "var(--positive-text)" }}>
          {subjectOf(approval.confirmedBy)} confirmed this on{" "}
          {approval.confirmedAt.slice(0, 10)}.
        </span>
      )}
    </div>
  );
}

/** The pages that link to a decision. */
function DecisionPages({
  id,
  snapshot,
  onNavigatePage,
}: Pick<SidebarViewRenderProps, "snapshot" | "onNavigatePage"> & {
  readonly id: string;
}) {
  const linked = new Set(
    snapshot.drift.edges
      .filter(
        (e) =>
          e.from === recordArtifactId("decisions", id) && isRecordedLink(e),
      )
      .map((e) => e.to),
  );
  const pages = snapshot.pages.filter((p) =>
    linked.has(pageArtifactId(p.slug)),
  );
  if (pages.length === 0) return null;
  return (
    <p
      data-atelier-component="decision-pages"
      className="at-text-muted mt-2 flex flex-wrap gap-x-2 text-[11px]"
    >
      Pages:
      {pages.map((p) => (
        <button
          key={p.slug}
          type="button"
          onClick={() => onNavigatePage(p.slug)}
          className="underline"
          style={{ color: "var(--accent-text)" }}
        >
          {p.title}
        </button>
      ))}
    </p>
  );
}

/**
 * Says which pages have an earlier version of a decision, so that the correction of them does not
 * surprise anybody.
 */
function EarlierVersionNote({
  pages,
  accepted,
}: {
  readonly pages: readonly Page[];
  readonly accepted: boolean;
}) {
  if (pages.length === 0) return null;
  const one = pages.length === 1;
  return (
    <p
      data-atelier-component="decision-earlier-version"
      className="at-text-support mb-2 text-xs"
    >
      {one ? "One page" : `${pages.length} pages`}{" "}
      {accepted ? "still" : "already"} {one ? "has" : "have"} the earlier
      version:{" "}
      {pages.map((p, i) => (
        <Fragment key={p.slug}>
          {i > 0 && (i === pages.length - 1 ? " and " : ", ")}
          <InitiativeLink
            path={`/pages/${p.slug}`}
            className="underline [color:var(--accent-text)]"
          >
            {p.title}
          </InitiativeLink>
        </Fragment>
      ))}
      .
      {!accepted &&
        ` An agent corrects ${one ? "it" : "them"} after you accept.`}
    </p>
  );
}

/** For an accepted decision whose correction nobody asked for, or whose task did not get done. */
function CorrectPagesButton({
  id,
  pages,
  snapshot,
  onSent,
}: {
  readonly id: string;
  readonly pages: readonly Page[];
  readonly snapshot: ClientSnapshot;
  readonly onSent: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  if (pages.length === 0) return null;
  const send = async (agent?: string) => {
    setError(
      await postDecision(id, "correct", { agent }).then(
        () => null,
        (err: Error) => err.message,
      ),
    );
    onSent();
  };
  return (
    <div className="mt-2">
      <EarlierVersionNote pages={pages} accepted />
      <WithAgentChoice snapshot={snapshot} auto={{ action: "apply-decision" }}>
        {({ chosenAgent }) => (
          <button
            type="button"
            onClick={() => void send(chosenAgent)}
            data-atelier-component="correct-pages-btn"
            title="Ask an agent to correct only these pages"
            className="at-btn-secondary px-3 py-1.5 text-xs font-semibold"
          >
            {pages.length === 1 ? "Correct this page" : "Correct these pages"}
          </button>
        )}
      </WithAgentChoice>
      {error && (
        <p className="mt-1 text-xs" style={{ color: "var(--danger-text)" }}>
          {error}
        </p>
      )}
    </div>
  );
}

function AcceptDecisionButton({
  id,
  revision,
  pages,
  snapshot,
  onAccepted,
}: {
  readonly snapshot: ClientSnapshot;
  readonly id: string;
  readonly revision: string | undefined;
  /** The pages with an earlier version, which an agent corrects after this. */
  readonly pages: readonly Page[];
  readonly onAccepted: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const accept = async (apply: boolean, agent?: string) => {
    setError(
      await postDecision(id, "accept", {
        revision,
        apply,
        agent,
        ...(!apply ? { expectedPages: pages.map((p) => p.slug) } : {}),
      }).then(
        () => null,
        (err: Error) => err.message,
      ),
    );
    onAccepted();
  };
  return (
    <div className="mt-2">
      <EarlierVersionNote pages={pages} accepted={false} />
      <button
        type="button"
        onClick={() => void accept(false)}
        data-atelier-component="accept-decision-btn"
        className="at-btn-primary px-3 py-1.5 text-xs font-semibold"
      >
        Accept
      </button>
      <span className="ml-2">
        <WithAgentChoice
          snapshot={snapshot}
          auto={{ action: "apply-decision" }}
        >
          {({ chosenAgent }) => (
            <button
              type="button"
              onClick={() => void accept(true, chosenAgent)}
              data-atelier-component="accept-and-apply-btn"
              title="Also ask an agent to update the pages that this decision affects"
              className="at-btn-secondary px-3 py-1.5 text-xs font-semibold"
            >
              Accept and apply
            </button>
          )}
        </WithAgentChoice>
      </span>
      {error && (
        <p className="mt-1 text-xs" style={{ color: "var(--danger-text)" }}>
          {error}
        </p>
      )}
    </div>
  );
}

/** Lets the user say that a decision is right, although something about it needs a check. */
function ConfirmDecisionButton({
  label,
  onConfirm,
  onConfirmed,
}: {
  readonly label: string;
  readonly onConfirm: () => Promise<unknown>;
  readonly onConfirmed: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const confirm = async () => {
    setSaving(true);
    try {
      await onConfirm();
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
    setSaving(false);
    onConfirmed();
  };
  return (
    <div className="mt-2">
      <button
        type="button"
        disabled={saving}
        onClick={() => void confirm()}
        data-atelier-component="confirm-decision-btn"
        className="at-btn-secondary px-3 py-1.5 text-xs font-semibold disabled:opacity-40"
      >
        {label}
      </button>
      {error && (
        <p className="mt-1 text-xs" style={{ color: "var(--danger-text)" }}>
          {error}
        </p>
      )}
    </div>
  );
}

/** Does what a button of a decision says, and throws why it could not. */
async function postDecision(
  id: string,
  action: "accept" | "confirm" | "correct",
  body: object,
) {
  const res = await fetch(
    contributorUrl(PLAYBOOK, `decisions/${encodeURIComponent(id)}/${action}`),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
  );
  if (res.ok) return;
  const failure = (await res.json().catch(() => ({}))) as { error?: string };
  throw new Error(failure.error ?? "This could not be saved.");
}

type DecisionFilter = DecisionCheck | "replaced" | "removed" | "drifted";

const DECISION_CHECKS: readonly {
  readonly id: DecisionFilter;
  readonly label: string;
  readonly help: string;
}[] = [
  {
    id: "proposed",
    label: "To accept",
    help: "An agent proposed these. They do not count until you accept them.",
  },
  {
    id: "reported",
    label: "To check",
    help: "An agent says that you approved these, but Atelier did not see it. If the words are yours, confirm the decision. If not, comment on it.",
  },
  {
    id: "missing",
    label: "No approval",
    help: "These are accepted, but nothing shows that you approved them. Most are older than the rule that every accepted decision links to your approval. Confirm the ones that are right, and comment on the others.",
  },
  {
    id: "replaced",
    label: "Replaced",
    help: "These no longer apply, because a newer decision replaces them or because their work is finished. Agents do not follow them.",
  },
  {
    id: "removed",
    label: "Removed",
    help: "Their pages were deleted, so these no longer apply. They are only here because something still points to them.",
  },
  {
    id: "drifted",
    label: "Drifted",
    help: "These build on another decision that changed later. Check whether they are still right.",
  },
];

const REVERSAL_COSTS = [
  { id: "one-way", label: "One-way door" },
  { id: "cheap", label: "Cheap" },
] as const;

function FilterButton({
  label,
  count,
  active,
  onClick,
}: {
  readonly label: string;
  readonly count: number;
  readonly active: boolean;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={`px-2 py-1 text-[11px] font-semibold ${
        active ? "at-btn-primary" : "at-btn-secondary"
      }`}
    >
      {label} {count}
    </button>
  );
}

function DecisionsView({
  records,
  snapshot,
  onNavigatePage,
  onReload,
}: SidebarViewRenderProps) {
  const [check, setCheck] = useState<DecisionFilter | null>(null);
  const [cost, setCost] = useState<Decision["reversalCost"] | null>(null);
  const canDecide = mayDo("decide");
  const revisions = new Map(records.map((r) => [r.id, r.revision]));
  const [search, setSearch] = useState("");
  const [topic, setTopic] = useState<string | null>(null);
  /** The decision that the user opened from another one. */
  const [shown, setShown] = useState<string | null>(null);
  /** The headings that the user folded or unfolded in the current selection. */
  const [toggled, setToggled] = useState<ReadonlySet<string>>(new Set());
  const all = records
    .map((r) => r.data as unknown as Decision)
    .sort((a, b) =>
      a.reversalCost === b.reversalCost
        ? a.id.localeCompare(b.id)
        : a.reversalCost === "one-way"
          ? -1
          : 1,
    );

  const titles = new Map(all.map((d) => [d.id, d.title]));
  /** The decisions that changed after this one was last checked. */
  const changedSources = new Map(
    snapshot.drift.nodes
      .filter((n) => n.drifted && n.collection === "decisions")
      .map((n) => [n.id, n.driftReasons]),
  );
  const changedFor = (id: string) =>
    changedSources.get(recordArtifactId("decisions", id));
  // A link to a decision that no longer applies still opens it.
  const linkedTo = window.location.hash.slice(1);
  const needs = (dec: Decision, wanted: typeof check) => {
    if (wanted === null) {
      return !isOver(dec) || recordAnchor(dec.id) === linkedTo;
    }
    if (wanted === "replaced" || wanted === "removed") {
      return dec.status === wanted;
    }
    return wanted === "drifted"
      ? !isOver(dec) && changedFor(dec.id) !== undefined
      : checkNeededFor(dec) === wanted;
  };
  const tasks = snapshot.signals
    .filter((s) => s.initiativeId === snapshot.initiative.id)
    .flatMap((s) => s.tasks);
  /** The same pages that the route behind **Accept** has corrected. */
  const withEarlierVersion = (id: string) => {
    const slugs = pagesWithEarlierVersion(id, {
      tasks,
      pages: snapshot.pages,
      drift: snapshot.drift,
    });
    return snapshot.pages.filter((p) => slugs.includes(p.slug));
  };
  const isCorrectionOnTheWay = ({ id, ...data }: Decision) =>
    hasOpenTask(tasks, decisionOrigin({ id, data })) ||
    hasOpenTask(tasks, correctionOrigin({ id, data }));
  const showDecision = (id: string) => {
    setCheck(null);
    setCost(null);
    setTopic(null);
    setSearch("");
    setShown(id);
    scrollToAnchor(recordAnchor(id));
  };
  const costs = (dec: Decision, wanted: typeof cost) =>
    wanted === null || dec.reversalCost === wanted;

  const q = search.trim().toLowerCase();
  const filtered = all.filter((dec) => {
    if (!needs(dec, check) || !costs(dec, cost)) return false;
    if (topic !== null && topicOf(dec) !== topic) return false;
    if (q) {
      const hay =
        `${dec.id} ${dec.title} ${dec.verdict} ${dec.rationale ?? ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  const groups = groupByTopic(filtered);
  const selected = Boolean(check || cost || topic || q);
  const selection = [check, cost, topic, q, shown, linkedTo].join("|");
  /** Everything is folded at first, unless the user searches or follows a link. */
  const isOpen = (group: (typeof groups)[number]) => {
    const opensByItself =
      selected ||
      groups.length === 1 ||
      group.decisions.some(
        (d) => d.id === shown || recordAnchor(d.id) === linkedTo,
      );
    return opensByItself !== toggled.has(`${selection}|${group.topic}`);
  };
  const toggle = (name: string) => {
    const next = new Set(toggled);
    const key = `${selection}|${name}`;
    if (!next.delete(key)) next.add(key);
    setToggled(next);
  };

  return (
    <div className="mx-auto max-w-4xl space-y-3 pb-8">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-bold">
          Decisions ({filtered.length}/{all.filter((d) => !isOver(d)).length})
        </h2>
        <div className="flex flex-wrap items-center gap-1">
          {DECISION_CHECKS.map((c) => (
            <FilterButton
              key={c.id}
              label={c.label}
              count={all.filter((d) => needs(d, c.id) && costs(d, cost)).length}
              active={check === c.id}
              onClick={() => setCheck(check === c.id ? null : c.id)}
            />
          ))}
          <span className="at-text-muted px-1" aria-hidden="true">
            |
          </span>
          {REVERSAL_COSTS.map((c) => (
            <FilterButton
              key={c.id}
              label={c.label}
              count={
                all.filter((d) => needs(d, check) && costs(d, c.id)).length
              }
              active={cost === c.id}
              onClick={() => setCost(cost === c.id ? null : c.id)}
            />
          ))}
        </div>
      </div>

      {check && (
        <p className="at-text-support text-xs">
          {DECISION_CHECKS.find((c) => c.id === check)?.help}
        </p>
      )}

      {all.length > 0 && (
        <div className="flex flex-wrap gap-2">
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search decisions…"
            className="at-input min-w-48 flex-1 px-3 py-1.5 text-xs"
          />
          <select
            aria-label="Topic"
            value={topic ?? ""}
            onChange={(e) => setTopic(e.target.value || null)}
            className="at-input px-2 py-1.5 text-xs"
          >
            <option value="">All topics</option>
            {groupByTopic(all).map((g) => (
              <option key={g.topic} value={g.topic}>
                {g.topic}
              </option>
            ))}
          </select>
        </div>
      )}

      {filtered.length === 0 ? (
        <p className="at-surface at-text-muted border border-dashed p-5 text-xs">
          {all.length === 0
            ? "No decisions recorded yet."
            : "No matching decisions."}
        </p>
      ) : (
        <div className="space-y-3">
          {groups.map((group) => (
            <section key={group.topic} className="space-y-3">
              <h3>
                <button
                  type="button"
                  aria-expanded={isOpen(group)}
                  onClick={() => toggle(group.topic)}
                  className="at-subtle flex w-full items-center gap-2 border px-3 py-2 text-left text-sm font-bold"
                >
                  {isOpen(group) ? (
                    <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5 shrink-0" />
                  )}
                  <span className="flex-1">{group.topic}</span>
                  <span className="at-text-muted font-mono text-xs">
                    {group.decisions.length}
                  </span>
                </button>
              </h3>
              {isOpen(group) &&
                group.decisions.map((dec) => (
                  <div
                    key={dec.id}
                    id={recordAnchor(dec.id)}
                    data-atelier-target={`decision:${dec.id}`}
                    data-atelier-artifact={recordArtifactId(
                      "decisions",
                      dec.id,
                    )}
                    className="at-surface border p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-semibold">{dec.title}</span>
                      <div className="flex items-center gap-1.5">
                        {dec.status === "proposed" && (
                          <span
                            className="border px-2 py-0.5 text-[11px] font-semibold"
                            style={{
                              backgroundColor: "var(--warn-subtle)",
                              borderColor: "var(--warn-border)",
                              color: "var(--warn-text)",
                            }}
                          >
                            To accept
                          </span>
                        )}
                        {dec.status === "replaced" && (
                          <span className="at-text-muted border px-2 py-0.5 text-[11px] font-semibold">
                            Replaced
                          </span>
                        )}
                        {dec.status === "removed" && (
                          <span className="at-text-muted border px-2 py-0.5 text-[11px] font-semibold">
                            Removed
                          </span>
                        )}
                        {changedFor(dec.id) && (
                          <span
                            className="inline-flex items-center gap-1 border px-2 py-0.5 text-[11px] font-semibold"
                            style={{
                              backgroundColor: "var(--warn-subtle)",
                              borderColor: "var(--warn-border)",
                              color: "var(--warn-text)",
                            }}
                          >
                            <AlertTriangle className="h-3 w-3" />
                            Drifted
                          </span>
                        )}
                        <span
                          className="border px-2 py-0.5 text-[11px] font-medium"
                          style={
                            dec.reversalCost === "one-way"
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
                          {dec.reversalCost === "one-way"
                            ? "One-way door"
                            : "Cheap"}
                        </span>
                      </div>
                    </div>
                    <div className="mt-2 text-sm font-medium leading-relaxed">
                      <MarkdownViewer
                        content={dec.verdict}
                        inline
                        onNavigatePage={onNavigatePage}
                      />
                    </div>
                    {dec.rationale && (
                      <div className="at-text-support mt-1 text-xs leading-relaxed [&_li]:text-xs [&_p]:my-1.5 [&_p]:text-xs">
                        <MarkdownViewer
                          content={dec.rationale}
                          onNavigatePage={onNavigatePage}
                        />
                      </div>
                    )}
                    <SavedBy
                      className="mt-1"
                      names={{ Proposed: dec.proposedBy }}
                    />
                    <DecisionProblems decision={dec} snapshot={snapshot} />
                    {dec.affectsNoPage ? (
                      <p className="at-text-muted mt-2 text-[11px]">
                        Affects no page.
                      </p>
                    ) : (
                      <DecisionPages
                        id={dec.id}
                        snapshot={snapshot}
                        onNavigatePage={onNavigatePage}
                      />
                    )}
                    {dec.removal && <RemovedWith removal={dec.removal} />}
                    {dec.replacement && (
                      <div className="at-border-subtle mt-2 border p-2 text-xs">
                        {dec.replacement.by && (
                          <p>
                            Replaced by{" "}
                            {dec.replacement.by.map((id, i) => (
                              <span key={id}>
                                {i > 0 && ", "}
                                <button
                                  type="button"
                                  onClick={() => showDecision(id)}
                                  className="underline"
                                  style={{ color: "var(--accent-text)" }}
                                >
                                  {titles.get(id) ?? id}
                                </button>
                              </span>
                            ))}
                          </p>
                        )}
                        {dec.replacement.reason && (
                          <p>{dec.replacement.reason}</p>
                        )}
                        <DecisionApproval
                          approval={dec.replacement.approval}
                          action="replaced"
                        />
                      </div>
                    )}
                    {dec.approval && (
                      <DecisionApproval approval={dec.approval} />
                    )}
                    {dec.noWorkApproval && (
                      <DecisionApproval
                        approval={dec.noWorkApproval}
                        action="no-work"
                      />
                    )}
                    {!dec.approval && dec.status === "accepted" && (
                      <p
                        className="mt-2 text-[11px]"
                        style={{ color: "var(--warn-text)" }}
                      >
                        Nothing shows that anybody approved this.
                      </p>
                    )}
                    {canDecide &&
                      ["reported", "missing"].includes(
                        checkNeededFor(dec) ?? "",
                      ) && (
                        <ConfirmDecisionButton
                          label="Confirm"
                          onConfirm={() =>
                            postDecision(dec.id, "confirm", {
                              revision: revisions.get(dec.id),
                            })
                          }
                          onConfirmed={onReload}
                        />
                      )}
                    {changedFor(dec.id) && (
                      <div className="mt-2 text-[11px]">
                        <p style={{ color: "var(--warn-text)" }}>
                          Changed since this was last checked:{" "}
                          {changedFor(dec.id)
                            ?.map(
                              (r) =>
                                titles.get(
                                  r.upstreamId.split(":").at(-1) ?? "",
                                ) ?? r.upstreamLabel,
                            )
                            .join(", ")}
                        </p>
                        {mayDo("write") && (
                          <ConfirmDecisionButton
                            label="Still right"
                            onConfirm={() =>
                              reconcileArtifacts([
                                recordArtifactId("decisions", dec.id),
                              ])
                            }
                            onConfirmed={onReload}
                          />
                        )}
                      </div>
                    )}
                    {dec.status === "proposed" && canDecide && (
                      <AcceptDecisionButton
                        id={dec.id}
                        revision={revisions.get(dec.id)}
                        pages={withEarlierVersion(dec.id)}
                        snapshot={snapshot}
                        onAccepted={onReload}
                      />
                    )}
                    {dec.status === "accepted" &&
                      mayDo("send-work") &&
                      !isCorrectionOnTheWay(dec) && (
                        <CorrectPagesButton
                          id={dec.id}
                          pages={withEarlierVersion(dec.id)}
                          snapshot={snapshot}
                          onSent={onReload}
                        />
                      )}
                  </div>
                ))}
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

export const decisionsView: SidebarViewSpec = {
  id: "decisions",
  label: "Decisions",
  phase: "discuss",
  collection: "decisions",
  order: 20,
  render: DecisionsView,
};

export const DecisionsBlock = (props: BlockRenderProps) => (
  <CollectionLinkStrip
    label="Decisions"
    collection="decisions"
    viewId="decisions"
    snapshot={props.snapshot}
    onNavigateView={props.onNavigateView}
  />
);
