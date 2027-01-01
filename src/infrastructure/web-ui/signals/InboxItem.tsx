import { OctagonAlert, X } from "lucide-react";
import { useState } from "react";
import {
  awaitedRecords,
  type InboxEntry,
  inboxKindOf,
} from "../../../model/index.ts";
import { mayDo } from "../access/may-do.ts";
import { SavedBy } from "../access/SavedBy.tsx";
import { AgentChoice, agentNameOf } from "../agents/AgentChoice.tsx";
import { type ClientSnapshot, sendTasksAgain } from "../api.ts";
import { AwaitedRecordLink } from "./AwaitedRecordLink.tsx";
import { SendAgainButton } from "./SendAgainButton.tsx";

const KIND_LABEL = {
  failed: "Failed",
  skipped: "Skipped",
  waiting: "Needs you",
  stopped: "Stopped",
} as const;

/** One result of an agent: what it did, why it did not, or what it needs from the user. */
export function InboxItem({
  item,
  snapshot,
  readOnly,
  onOpenView,
  onOpenPage,
  onRemove,
  onChanged,
}: {
  readonly item: InboxEntry;
  readonly snapshot: ClientSnapshot;
  readonly readOnly: boolean;
  readonly onOpenView: (viewId: string, anchor: string) => void;
  readonly onOpenPage: (slug: string, anchor?: string) => void;
  readonly onRemove: () => void;
  readonly onChanged: () => void;
}) {
  const signal = snapshot.signals.find((s) => s.id === item.signalId);
  const tasks = (signal?.tasks ?? []).filter((t) =>
    item.taskIds?.includes(t.id),
  );
  const labels = tasks.flatMap((t) => t.target?.label ?? []);
  const again = tasks.filter(
    (t) => (t.status === "failed" || t.skipped) && !t.sentAgainAs,
  );
  const waiting = tasks.find((t) => t.status === "waiting");
  const kind = inboxKindOf(item);
  const asked = item.awaits ?? (waiting ? awaitedRecords(waiting) : []);
  const { link } = item;
  const agents = [
    ...new Set(tasks.flatMap((t) => agentNameOf(snapshot, t.agent) ?? [])),
  ];
  const finished = tasks.find((t) => t.finishedBy)?.finishedBy;
  const [sent] = again;
  const [agent, setAgent] = useState<string | null>(null);

  return (
    <li
      data-atelier-component="inbox-item"
      className="flex items-start justify-between gap-2 border p-2.5 text-xs"
      style={
        item.read
          ? {
              backgroundColor: "var(--bg-subtle)",
              borderColor: "var(--border-subtle)",
              color: "var(--text-support)",
            }
          : kind === "stopped"
            ? {
                backgroundColor: "var(--warn-subtle)",
                borderColor: "var(--warn-border)",
                color: "var(--text-default)",
              }
            : {
                backgroundColor: "var(--accent-subtle)",
                borderColor: "var(--accent-bg)",
                color: "var(--text-default)",
              }
      }
    >
      <div className="min-w-0 flex-1 space-y-1 break-words">
        {labels.length + agents.length > 0 && (
          <span className="at-text-muted block text-[10px]">
            {[...agents, [...new Set(labels)].join(", ")]
              .filter(Boolean)
              .join(" · ")}
          </span>
        )}
        <p>
          {kind && (
            <strong
              style={{
                color:
                  kind === "failed" ? "var(--danger-text)" : "var(--warn-text)",
              }}
            >
              {kind === "stopped" && (
                <OctagonAlert
                  aria-hidden="true"
                  className="mr-1 inline h-3.5 w-3.5"
                />
              )}
              {KIND_LABEL[kind]}:{" "}
            </strong>
          )}
          {item.summary}
        </p>
        {finished && <SavedBy names={{ Finished: finished }} />}
        {asked.map((ref) => (
          <p key={ref.id}>
            <AwaitedRecordLink
              snapshot={snapshot}
              waitsFor={ref}
              onOpen={onOpenView}
            />
          </p>
        ))}
        {link && (
          <p>
            <button
              type="button"
              onClick={() => onOpenPage(link.page, link.anchor)}
              className="text-left font-semibold underline"
              style={{ color: "var(--accent-text)" }}
            >
              {link.label}
            </button>
          </p>
        )}
        {mayDo("send-work") && again.length > 0 && (
          <SendAgainButton
            onSend={async () => {
              await sendTasksAgain(
                item.signalId ?? "",
                again.map((t) => t.id),
                agent ?? undefined,
              );
              onChanged();
            }}
          >
            <AgentChoice
              compact
              snapshot={snapshot}
              value={agent ?? sent?.chosenAgent ?? ""}
              onChange={setAgent}
              {...(sent && !sent.origin
                ? { auto: { action: sent.action } }
                : {})}
            />
          </SendAgainButton>
        )}
      </div>
      {!readOnly && (
        <button
          type="button"
          onClick={onRemove}
          title="Remove message"
          aria-label="Remove message"
          className="at-text-muted shrink-0 p-0.5 hover:opacity-70"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </li>
  );
}
