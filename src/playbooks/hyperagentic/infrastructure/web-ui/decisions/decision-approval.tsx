import { InitiativeLink, subjectOf } from "../../../../../client.ts";
import {
  type Approval,
  approvalSchema,
  doubtAbout,
} from "../../../model/decisions/index.ts";

/** Where the user decided to archive something that was not ready. */
export function ArchiveBasis({ basis }: { readonly basis: unknown }) {
  const { data } = approvalSchema.safeParse(basis);
  return data ? <DecisionApproval approval={data} action="decided" /> : null;
}

/** What the user said, and a warning if an agent reported it. */
export function DecisionApproval({
  approval,
  action = "approved",
}: {
  readonly approval: Approval;
  readonly action?: "approved" | "replaced" | "no-work" | "decided";
}) {
  const reported = doubtAbout(approval);
  const what = {
    approved: approval.kind === "button" ? "accepted this" : "approved this",
    replaced: "replaced this",
    "no-work": "decided against work",
    decided: "decided this",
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
