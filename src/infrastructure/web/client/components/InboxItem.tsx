import { X } from "lucide-react";
import { useState } from "react";
import { awaitedRecords, type InboxEntry } from "../../../../model/index.ts";
import { type ClientSnapshot, sendTasksAgain } from "../api.ts";
import { AgentChoice, agentNameOf } from "./AgentChoice.tsx";
import { AwaitedRecordLink } from "./AwaitedRecordLink.tsx";
import { SendAgainButton } from "./SendAgainButton.tsx";

const KIND_LABEL = {
  failed: "Failed",
  skipped: "Skipped",
  waiting: "Waiting for you",
} as const;

/** One result of an agent: what it did, why it did not, or what it needs from the user. */
export function InboxItem({
  item,
  snapshot,
  readOnly,
  onOpenView,
  onRemove,
  onChanged,
}: {
  readonly item: InboxEntry;
  readonly snapshot: ClientSnapshot;
  readonly readOnly: boolean;
  readonly onOpenView: (viewId: string, anchor: string) => void;
  readonly onRemove: () => void;
  readonly onChanged: () => void;
}) {
  const here =
    !item.initiativeId || item.initiativeId === snapshot.activeInitiativeId;
  const initiative = snapshot.initiatives.find(
    (i) => i.id === item.initiativeId,
  );
  const signal = snapshot.signals.find((s) => s.id === item.signalId);
  const tasks = (signal?.tasks ?? []).filter((t) =>
    item.taskIds?.includes(t.id),
  );
  const labels = (signal?.items ?? []).flatMap((it, i) =>
    item.taskIds?.includes(signal?.tasks?.[i]?.id ?? "") && it.target?.label
      ? [it.target.label]
      : [],
  );
  const again = tasks.filter(
    (t) => (t.status === "failed" || t.skipped) && !t.sentAgainAs,
  );
  const waiting = tasks.find((t) => t.status === "waiting");
  const agents = [
    ...new Set(tasks.flatMap((t) => agentNameOf(snapshot, t.agent) ?? [])),
  ];
  const sentItem = signal?.items.find(
    (_, i) => signal.tasks?.[i]?.id === again[0]?.id,
  );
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
          : {
              backgroundColor: "var(--accent-subtle)",
              borderColor: "var(--accent-bg)",
              color: "var(--text-default)",
            }
      }
    >
      <div className="min-w-0 flex-1 space-y-1 break-words">
        {!here && (
          <span className="at-text-muted block text-[10px]">
            {initiative?.title ?? "Deleted initiative"}
          </span>
        )}
        {labels.length + agents.length > 0 && (
          <span className="at-text-muted block text-[10px]">
            {[...agents, [...new Set(labels)].join(", ")]
              .filter(Boolean)
              .join(" · ")}
          </span>
        )}
        <p>
          {item.kind && (
            <strong
              style={{
                color:
                  item.kind === "failed"
                    ? "var(--danger-text)"
                    : "var(--warn-text)",
              }}
            >
              {KIND_LABEL[item.kind]}:{" "}
            </strong>
          )}
          {item.summary}
        </p>
        {here &&
          waiting &&
          awaitedRecords(waiting).map((ref) => (
            <p key={ref.id}>
              <AwaitedRecordLink
                snapshot={snapshot}
                waitsFor={ref}
                onOpen={onOpenView}
              />
            </p>
          ))}
        {!readOnly && again.length > 0 && (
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
            {here && (
              <AgentChoice
                compact
                snapshot={snapshot}
                value={agent ?? sentItem?.agent ?? ""}
                onChange={setAgent}
                {...(sentItem && !sentItem.source
                  ? { auto: { action: sentItem.action } }
                  : {})}
              />
            )}
          </SendAgainButton>
        )}
      </div>
      {!readOnly && (
        <button
          type="button"
          onClick={onRemove}
          title="Remove update"
          aria-label="Remove update"
          className="at-text-muted shrink-0 p-0.5 hover:opacity-70"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </li>
  );
}
