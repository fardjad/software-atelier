import {
  CheckCircle2,
  CircleDashed,
  CircleDot,
  CircleHelp,
  CircleStop,
  Loader2,
  XCircle,
} from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import type {
  AgentInstance,
  AgentsState,
  InstanceStatus,
  TaskGroup,
  TaskStatus,
} from "../../../agents/model.ts";
import { agentsSource } from "./source.ts";

export function useAgents(): AgentsState {
  return useSyncExternalStore(
    agentsSource.subscribe,
    agentsSource.get,
    agentsSource.get,
  );
}

export function agentName(state: AgentsState, id: string): string {
  return state.agents.find((a) => a.id === id)?.name ?? id;
}

type Status = InstanceStatus | TaskStatus;

const STATUS: Record<
  Status,
  {
    readonly label: string;
    readonly color: string;
    readonly Icon: typeof Loader2;
  }
> = {
  ready: { label: "In line", color: "var(--text-muted)", Icon: CircleDashed },
  running: { label: "Working", color: "var(--accent-text)", Icon: Loader2 },
  waiting: { label: "Needs you", color: "var(--warn-text)", Icon: CircleHelp },
  working: { label: "Working", color: "var(--accent-text)", Icon: Loader2 },
  starting: {
    label: "Starting",
    color: "var(--text-muted)",
    Icon: CircleDashed,
  },
  idle: { label: "Idle", color: "var(--text-support)", Icon: CircleDot },
  done: { label: "Done", color: "var(--positive-text)", Icon: CheckCircle2 },
  failed: { label: "Not done", color: "var(--danger-text)", Icon: XCircle },
  closed: { label: "Stopped", color: "var(--text-muted)", Icon: CircleStop },
};

export function StatusIcon({ status }: { readonly status: Status }) {
  const { Icon, color, label } = STATUS[status];
  return (
    <Icon
      role="img"
      aria-label={label}
      className={`h-3.5 w-3.5 shrink-0 ${status === "running" || status === "working" ? "motion-safe:animate-spin" : ""}`}
      style={{ color }}
    />
  );
}

export function StatusLabel({ status }: { readonly status: Status }) {
  const { label, color } = STATUS[status];
  return (
    <span className="text-[11px] font-semibold" style={{ color }}>
      {label}
    </span>
  );
}

export function formatCost(cost: number | null): string {
  if (cost === null) return "Cost unknown";
  if (cost > 0 && cost < 0.01) return "< $0.01";
  return `$${cost.toFixed(2)}`;
}

export function formatTokens(n: number): string {
  return n >= 1000 ? `${Math.round(n / 1000)}k` : String(n);
}

/** For example "4m 12s". It counts while the tasks run. */
export function Elapsed({ group }: { readonly group: TaskGroup }) {
  const live = group.status === "running";
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!live) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [live]);
  if (!group.startedAt) return null;
  const s = Math.max(
    0,
    Math.floor(((group.endedAt ?? now) - group.startedAt) / 1000),
  );
  const m = Math.floor(s / 60);
  return (
    <span className="tabular-nums">
      {m > 0 ? `${m}m ` : ""}
      {s % 60}s
    </span>
  );
}

/** What the instance is doing right now, in a few words. */
export function currentAction(instance: AgentInstance): string {
  if (instance.status === "starting") return "Starting";
  if (instance.status === "idle") return "Waits for a task or a message";
  const last = instance.log.at(-1);
  switch (last?.kind) {
    case "tool":
      return `${last.name}: ${last.input}`;
    case "scout":
      return last.answer ? "Read the scout's answer" : "Waits for the scout";
    case "question":
      return last.answer ? "Continues with your answer" : last.text;
    case "text":
    case "result":
      return last.text.replace(/[`*]/g, "");
    case "user":
      return "Reads your message";
    default:
      return "Reads the task";
  }
}
