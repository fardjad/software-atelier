import { CheckCircle2, Loader2, MessageCircleQuestion, X } from "lucide-react";
import { useEffect, useState } from "react";
import {
  inboxKindOf,
  isSignalClaimExpired,
  isTaskFinal,
  type Signal,
} from "../../../../model/index.ts";
import { type ClientSnapshot, cancelSignal, releaseSignal } from "../api.ts";
import { AwaitedRecordLink } from "./AwaitedRecordLink.tsx";
import { TaskWaitNotice } from "./TaskWaitNotice.tsx";

interface AgentActivityBarProps {
  readonly activeSignals: readonly Signal[];
  readonly latestDone: Signal | null;
  readonly formatSignalLabel?: (signal: Signal) => string | null;
  readonly onCancelled?: () => void;
  readonly snapshot: ClientSnapshot;
  readonly onOpenView: (viewId: string, anchor: string) => void;
}

function formatSignalSummary(
  sig: Signal,
  customFormatter?: (signal: Signal) => string | null,
): string {
  const custom = customFormatter?.(sig);
  if (custom) return custom;
  const [first] = sig.tasks;
  if (!first) return sig.id;
  const targetLabel = first.target?.label ? ` · ${first.target.label}` : "";
  const extra = sig.tasks.length > 1 ? ` (+${sig.tasks.length - 1} more)` : "";
  switch (first.action) {
    case "reconcile":
      return `Reconciling${targetLabel}`;
    case "update-page":
      return `Updating${targetLabel}`;
    case "check-measures":
      return `Checking measures${targetLabel}`;
    case "self-dev-edit":
      return `Changing Atelier${targetLabel}${extra}`;
    default:
      return `${first.message.slice(0, 72)}${first.message.length > 72 ? "…" : ""}${extra}`;
  }
}

/** For example "3 of 4", if there is more than one task. */
function progressOf(signal: Signal): string | null {
  const tasks = signal.tasks;
  if (tasks.length < 2) return null;
  const waiting = tasks.filter((t) => t.status === "waiting").length;
  return `${tasks.filter(isTaskFinal).length} of ${tasks.length}${waiting > 0 ? `, ${waiting} waiting for you` : ""}`;
}

/** Says so if an agent finished without doing everything. */
function finishedLabel(signal: Signal): string {
  const tasks = signal.tasks;
  if (tasks.length > 0 && tasks.every((t) => t.skipped && !t.claimId)) {
    return "Cancelled";
  }
  const open = tasks.filter((t) => t.status === "failed" || t.skipped).length;
  return open > 0 ? `Agent finished, ${open} not done` : "Agent finished";
}

export function AgentActivityBar({
  activeSignals,
  latestDone,
  formatSignalLabel,
  onCancelled,
  snapshot,
  onOpenView,
}: AgentActivityBarProps) {
  const [elapsedSec, setElapsedSec] = useState(0);
  const [error, setError] = useState<{ id: string; text: string } | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [dismissedDoneId, setDismissedDoneId] = useState<string | null>(null);
  const [shownDone, setShownDone] = useState<Signal | null>(null);

  // What an agent works on now says more than what is still waiting in front of it.
  const primary =
    activeSignals.find((s) => s.status === "claimed") ??
    activeSignals[0] ??
    null;

  // Live elapsed seconds counter while waiting on an active signal
  useEffect(() => {
    if (!primary) {
      setElapsedSec(0);
      return;
    }
    const startMs = new Date(primary.createdAt).getTime();
    const tick = () => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - startMs) / 1000)));
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [primary]);

  // Briefly display a completion confirmation banner whenever a signal finishes
  useEffect(() => {
    if (!latestDone || latestDone.id === dismissedDoneId) return;
    if (!latestDone.finishedAt) return;
    const ageMs = Date.now() - new Date(latestDone.finishedAt).getTime();
    if (ageMs > 8000) return;
    setShownDone(latestDone);
    const timer = setTimeout(
      () => {
        setShownDone((cur) => (cur?.id === latestDone.id ? null : cur));
      },
      Math.max(1500, 7000 - ageMs),
    );
    return () => clearTimeout(timer);
  }, [latestDone, dismissedDoneId]);

  if (primary) {
    const isClaimed = primary.status === "claimed";
    const isExpired = isSignalClaimExpired(primary, Date.now());
    const isWorking = isClaimed && !isExpired;
    const held = primary.tasks?.find((t) => snapshot.taskHoldups?.[t.id]);
    const holdup = held && snapshot.taskHoldups?.[held.id];
    const statusText = isWorking
      ? "Agent working"
      : holdup
        ? `In line. ${holdup}`
        : isExpired
          ? "Agent stopped responding, waiting for a listener"
          : "Waiting for agent listener";

    return (
      <div
        data-atelier-component="agent-activity-bar"
        className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b px-5 py-2 text-xs"
        style={{
          backgroundColor: isWorking
            ? "var(--accent-subtle)"
            : "var(--warn-subtle)",
          borderColor: isWorking ? "var(--accent-bg)" : "var(--warn-border)",
          color: isWorking ? "var(--accent-text)" : "var(--warn-text)",
        }}
      >
        <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
          {isWorking ? (
            <span className="shrink-0 font-bold tracking-wide uppercase">
              {statusText}
            </span>
          ) : (
            <TaskWaitNotice
              snapshot={snapshot}
              task={held}
              message={statusText}
              waitingForListener={!holdup && !isExpired}
            />
          )}
          <span className="truncate opacity-90">
            {formatSignalSummary(primary, formatSignalLabel)}
          </span>
          {progressOf(primary) && (
            <span
              data-atelier-component="agent-progress"
              className="shrink-0 border px-1.5 py-0.5 font-mono text-[10px] font-semibold"
            >
              {progressOf(primary)}
            </span>
          )}
          {activeSignals.length > 1 && (
            <span className="shrink-0 border px-1.5 py-0.5 font-mono text-[10px] font-semibold">
              +{activeSignals.length - 1} queued
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-3">
          {error?.id === primary.id && <span role="alert">{error.text}</span>}
          <span className="font-mono text-[11px] opacity-80">
            {primary.id} · {elapsedSec}s
          </span>
          <button
            type="button"
            disabled={cancellingId === primary.id}
            onClick={async () => {
              setCancellingId(primary.id);
              setError(null);
              try {
                await (isClaimed
                  ? releaseSignal(primary.id)
                  : cancelSignal(primary.id));
              } catch (err) {
                setError({
                  id: primary.id,
                  text: err instanceof Error ? err.message : String(err),
                });
              } finally {
                onCancelled?.();
                setCancellingId(null);
              }
            }}
            title={
              isClaimed
                ? "Take this back from the agent and offer it to the next listener"
                : "Withdraw this. You can send it again later."
            }
            className="border px-2 py-0.5 text-[11px] font-semibold hover:opacity-80 disabled:opacity-40"
            style={{
              borderColor: isWorking
                ? "var(--accent-bg)"
                : "var(--warn-border)",
            }}
          >
            {isClaimed ? "Send again" : "Cancel"}
          </button>
        </div>
      </div>
    );
  }

  if (shownDone) {
    // What the finished work asked the user, as long as it is not answered.
    const asking = snapshot.inbox.filter(
      (e) => e.signalId === shownDone.id && inboxKindOf(e) === "waiting",
    );
    const asked = asking.flatMap((e) => e.awaits ?? []);
    const isAsking = asked.length > 0;
    const Icon = isAsking ? MessageCircleQuestion : CheckCircle2;
    return (
      <div
        data-atelier-component="agent-activity-bar"
        className="flex shrink-0 items-center justify-between gap-3 border-b px-5 py-2 text-xs"
        style={{
          backgroundColor: isAsking
            ? "var(--warn-subtle)"
            : "var(--positive-subtle)",
          borderColor: isAsking ? "var(--warn-border)" : "var(--positive-text)",
          color: isAsking ? "var(--warn-text)" : "var(--positive-text)",
        }}
      >
        <div
          className={`flex min-w-0 items-center gap-x-2 gap-y-1 ${isAsking ? "flex-wrap" : ""}`}
        >
          <Icon className="h-3.5 w-3.5 shrink-0" />
          <span className="shrink-0 font-bold uppercase">
            {isAsking ? "Waiting for you" : finishedLabel(shownDone)}
          </span>
          <span className={isAsking ? "min-w-0" : "truncate"}>
            {isAsking
              ? asking.map((e) => e.summary).join(" ")
              : (shownDone.summary ??
                formatSignalSummary(shownDone, formatSignalLabel))}
          </span>
          {asked.map((ref) => (
            <AwaitedRecordLink
              key={ref.id}
              snapshot={snapshot}
              waitsFor={ref}
              onOpen={onOpenView}
            />
          ))}
        </div>
        <button
          type="button"
          onClick={() => {
            setDismissedDoneId(shownDone.id);
            setShownDone(null);
          }}
          className="shrink-0 p-0.5 hover:opacity-75"
          aria-label="Dismiss"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    );
  }

  return null;
}
